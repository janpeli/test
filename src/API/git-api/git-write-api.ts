import { store } from "@/app/store";
import { refreshProjectStructure } from "@/API/project-api/project-tree";
import { reloadOpenFilesFromDisk } from "@/API/editor-api/reload-open-files";
import { addErrorMessage, addOutputMessage } from "../GUI-api/status-panel-api";
import { refreshGitInfo } from "./git-api";
import type { GitWriteResult } from "electron/src/project";

/** Runs one write op: calls IPC, reports to the status panel, refreshes git
 * info. Expected failures come back as results; thrown IPC errors are folded
 * into an `error` result so callers handle one shape. If the project changed
 * while the op ran, the result is returned without reporting or refreshing
 * (`stale: true`) — it belongs to the previous project. */
async function run(
  label: string,
  op: (folderPath: string) => Promise<GitWriteResult>,
  quietSuccess = false,
): Promise<GitWriteResult & { stale?: boolean }> {
  const folderPath = store.getState().projectAPI.folderPath;
  if (!folderPath)
    return { ok: false, kind: "error", message: "No project is open." };
  let result: GitWriteResult;
  try {
    result = await op(folderPath);
  } catch (error) {
    result = { ok: false, kind: "error", message: (error as Error).message };
  }
  if (store.getState().projectAPI.folderPath !== folderPath)
    return { ...result, stale: true };
  if (result.ok) {
    if (!quietSuccess) addOutputMessage(result.summary ?? `${label} done`);
  } else if (result.kind === "nothing") {
    // Expected no-op ("nothing to commit"), not an error.
    addOutputMessage(`${label}: ${result.message}`);
  } else {
    addErrorMessage(`${label} failed: ${result.message}`, "error");
  }
  await refreshGitInfo();
  return result;
}

export const stageFiles = (paths: string[]) =>
  run("Stage", (f) => window.project.gitStageFiles(f, paths), true);

export const unstageFiles = (paths: string[]) =>
  run("Unstage", (f) => window.project.gitUnstageFiles(f, paths), true);

export const discardFiles = async (paths: string[]) => {
  const result = await run("Discard", (f) =>
    window.project.gitDiscardFiles(f, paths),
  );
  if (result.stale) return result;
  // Working tree changed underneath the app even on partial failure.
  // Reload first: a clean tab whose file was deleted is closed with a status
  // message by the reload, rather than silently by the tree refresh.
  await reloadOpenFilesFromDisk();
  await refreshProjectStructure();
  return result;
};

export const commitChanges = (message: string, all: boolean) =>
  run("Commit", (f) => window.project.gitCommit(f, message, { all }));
