import { store } from "@/app/store";
import { addErrorMessage, addOutputMessage } from "../GUI-api/status-panel-api";
import {
  applyDiskContentToOpenFile,
  closeFile,
  setOpenFileMtime,
} from "./editor-api";
import {
  classifyReadError,
  decideReload,
  keepDirtyWarningKey,
  type DiskRead,
} from "./reload-open-files.core";
import type { EditedFile } from "./editor-api.slice";

const findOpenFile = (id: string): EditedFile | undefined => {
  for (const ed of store.getState().editorAPI.editors) {
    const file = ed.editedFiles.find((f) => f.id === id);
    if (file) return file;
  }
  return undefined;
};

// Last "kept dirty" warning per file (see keepDirtyWarningKey): without it
// every later pull/switch/discard would repeat the same warning, since a dirty
// file's save baseline never moves.
const warnedKeepDirty = new Map<string, string>();

const MISSING_KEY = "missing";

/**
 * Warns (once) that a dirty open file no longer exists on disk. Shared with
 * the project-structure refresh (`reconcileOpenFilesAfterRefresh`), which
 * runs right after a reload and would otherwise report the same file again.
 */
export function warnDirtyFileMissing(id: string, name: string): void {
  if (warnedKeepDirty.get(id) === MISSING_KEY) return;
  warnedKeepDirty.set(id, MISSING_KEY);
  addErrorMessage(
    `"${name}" was removed on disk. Your unsaved changes are kept open — saving will recreate the file.`,
    "warning"
  );
}

/** The file exists again: a later disappearance should warn anew. */
export function clearDirtyFileMissingWarning(id: string): void {
  if (warnedKeepDirty.get(id) === MISSING_KEY) warnedKeepDirty.delete(id);
}

const readFromDisk = async (folderPath: string, id: string): Promise<DiskRead> => {
  try {
    const { content, mtimeMs } = await window.project.getFileContent({
      filePath: id,
      folderPath,
    });
    return { kind: "ok", content, mtimeMs };
  } catch (error) {
    return classifyReadError((error as Error)?.message ?? String(error));
  }
};

const runReload = async (): Promise<void> => {
  const folderPath = store.getState().projectAPI.folderPath;
  if (!folderPath) return;

  // Files are unique across editor panes (a second view activates the
  // existing tab), so one pass over all editors covers every open file.
  // New, never-saved files have no disk copy and are skipped up front.
  const ids = store
    .getState()
    .editorAPI.editors.flatMap((ed) => ed.editedFiles)
    .filter((f) => !f.isNew)
    .map((f) => f.id);
  if (ids.length === 0) return;

  const reads = await Promise.all(ids.map((id) => readFromDisk(folderPath, id)));
  // The project changed (closed / switched) while reading: results are stale.
  if (store.getState().projectAPI.folderPath !== folderPath) return;
  // Forget closed files (and the previous project's).
  for (const id of [...warnedKeepDirty.keys()])
    if (!findOpenFile(id)) warnedKeepDirty.delete(id);

  let reloaded = 0;
  ids.forEach((id, i) => {
    // Decide against the *current* editor state, so a file edited (made
    // dirty) or closed while we were reading is respected.
    const file = findOpenFile(id);
    const decision = decideReload(file, reads[i]);
    const name = file?.name ?? id;
    const warnKey = keepDirtyWarningKey(decision, reads[i]);
    if (warnKey === null) warnedKeepDirty.delete(id);
    switch (decision.action) {
      case "reload":
        applyDiskContentToOpenFile(id, decision.content, decision.mtimeMs);
        reloaded++;
        break;
      case "touch":
        setOpenFileMtime(id, decision.mtimeMs);
        break;
      case "close":
        closeFile(id);
        addErrorMessage(`"${name}" no longer exists on disk and was closed.`, "info");
        break;
      case "keep-dirty":
        if (decision.reason === "missing") {
          warnDirtyFileMissing(id, name);
          break;
        }
        if (warnedKeepDirty.get(id) === warnKey) break;
        warnedKeepDirty.set(id, warnKey!);
        addErrorMessage(
          `"${name}" changed on disk but has unsaved changes, so it was not reloaded. Saving will ask before overwriting the disk version.`,
          "warning"
        );
        break;
      case "error":
        addErrorMessage(`Could not re-read "${name}" from disk: ${decision.message}`, "warning");
        break;
      case "skip":
        break;
    }
  });
  if (reloaded > 0)
    addOutputMessage(
      `Reloaded ${reloaded} open file${reloaded === 1 ? "" : "s"} from disk.`
    );
};

let running: Promise<void> | null = null;
let queued: Promise<void> | null = null;

/**
 * Re-reads every open, non-dirty file from disk after the working tree changed
 * underneath the editor (pull, branch switch, abort merge, discard, external
 * change). Per file (decision in reload-open-files.core.ts):
 *
 * - **clean + changed** → content + `mtimeMs` replaced via
 *   `applyDiskContentToOpenFile` (Monaco applies it as an external edit, so
 *   its undo stack survives; the form re-parses and remounts via `formSync`;
 *   conflicted files switch to SOURCE);
 * - **clean + only mtime moved** → save baseline refreshed;
 * - **clean + vanished** → tab closed, info message in the status panel;
 * - **dirty** → left alone; a warning when the disk copy changed or vanished
 *   (the save path's mtime check will then ask before overwriting);
 * - **new (never saved)** → skipped.
 *
 * Safe to call at any time and from anywhere (also intended for a future
 * window-focus / status-bar trigger). Calls are coalesced: while a reload runs,
 * further calls share one queued re-run, which resolves when it has finished.
 */
export function reloadOpenFilesFromDisk(): Promise<void> {
  if (!running) {
    running = runReload()
      .catch((error) =>
        addErrorMessage(`Reloading open files failed: ${(error as Error).message}`, "error")
      )
      .finally(() => {
        running = null;
      });
    return running;
  }
  if (!queued) {
    queued = running.then(() => {
      queued = null;
      return reloadOpenFilesFromDisk();
    });
  }
  return queued;
}
