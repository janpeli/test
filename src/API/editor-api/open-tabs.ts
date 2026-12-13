// Remembers the open tabs of each project and reopens them with it.
import { store } from "@/app/store";
import { clearCanvasView } from "@/lib/canvas/canvas-view-store";
import { addErrorMessage } from "../GUI-api/status-panel-api";
import { refreshGitInfo } from "../git-api/git-api";
import { findProjectStructureById } from "../project-api/utils";
import { hasConflictMarkers } from "./conflict-markers.core";
import {
  closeEditor,
  EditedFile,
  EditorState,
  restoreEditors,
  setFileActiveViews,
} from "./editor-api.slice";
import { createEditedFile, showSourceIfConflicted } from "./editor-api";
import { clearFormSync } from "./editor-form-sync.slice";
import { removeForm } from "./editor-forms.slice";
import { clearAllFormHistory } from "./editor-history.slice";
import {
  openTabsKey,
  parseTabs,
  SavedTab,
  snapshotTabs,
  UnreadTab,
  withUnreadTabs,
} from "./open-tabs.core";
import { classifyReadError } from "./reload-open-files.core";

// The folder whose tabs are being saved. Null while a project is being opened
// or closed, so the transiently empty editor never overwrites the saved tabs.
let trackedFolder: string | null = null;
let subscribed = false;
// Tabs of the tracked project that could not be read when it was opened. They
// stay remembered, so the next launch tries again.
let unreadTabs: UnreadTab[] = [];
let lastEditorState: unknown;
let lastJson: string | undefined;

const openFiles = () =>
  store.getState().editorAPI.editors.flatMap((ed) => ed.editedFiles);

function saveTabs() {
  const { editorAPI, projectAPI } = store.getState();
  if (!trackedFolder || projectAPI.folderPath !== trackedFolder) return;
  if (editorAPI === lastEditorState) return;
  lastEditorState = editorAPI;
  // Opened by the user meanwhile: an ordinary tab again.
  const ids = new Set(openFiles().map((f) => f.id));
  unreadTabs = unreadTabs.filter((u) => !ids.has(u.tab.id));
  const json = JSON.stringify(
    withUnreadTabs(snapshotTabs(editorAPI), unreadTabs)
  );
  if (json === lastJson) return;
  lastJson = json;
  try {
    localStorage.setItem(openTabsKey(trackedFolder), json);
  } catch {
    // Not remembered; nothing else depends on it.
  }
}

function subscribe() {
  if (subscribed) return;
  subscribed = true;
  store.subscribe(saveTabs);
}

function trackTabs(folder: string, unread: UnreadTab[]) {
  trackedFolder = folder;
  unreadTabs = unread;
  lastEditorState = undefined;
  lastJson = undefined;
  subscribe();
  saveTabs();
}

/**
 * Closes every tab without prompting; the project's remembered tabs are kept.
 * Form data goes too: it is keyed by project-relative id, so it would leak
 * into a same-named file of the next project.
 */
export function closeAllTabs() {
  trackedFolder = null;
  unreadTabs = [];
  const ids = openFiles().map((f) => f.id);
  store.dispatch(closeEditor());
  for (const id of ids) {
    store.dispatch(removeForm(id));
    store.dispatch(clearFormSync(id));
    clearCanvasView(id);
  }
  store.dispatch(clearAllFormHistory());
}

/**
 * Call before switching to `folder`, once unsaved edits have been dealt with
 * (`confirmLeaveProject`): closes the tabs of any other project. None may stay
 * open — file ids are project-relative, so saving one would write it into
 * `folder`.
 */
export function closeTabsOfOtherProject(folder: string) {
  if (store.getState().projectAPI.folderPath !== folder) closeAllTabs();
}

// Undefined when the file no longer exists; throws when it can't be read.
async function readTab(
  folder: string,
  tab: SavedTab
): Promise<EditedFile | undefined> {
  const structure = store.getState().projectAPI.projectStructure;
  const node = structure && findProjectStructureById(structure, tab.id);
  if (!node || node.isFolder) return undefined;
  try {
    const { content, mtimeMs } = await window.project.getFileContent({
      filePath: tab.id,
      folderPath: folder,
    });
    const file = createEditedFile(
      tab.id,
      node.name,
      content,
      node.plugin_uuid as string,
      node.sufix
    );
    return {
      ...file,
      mtimeMs,
      paneSizes: tab.paneSizes,
      activeProductName: tab.product,
    };
  } catch (error) {
    const message = (error as Error)?.message ?? String(error);
    if (classifyReadError(message).kind === "missing") return undefined;
    throw error;
  }
}

/**
 * Reopens the tabs last open in `folder` (the just-opened project) and starts
 * remembering changes. Files that no longer exist are skipped, unreadable ones
 * are reported and stay remembered; files opened while reading are kept.
 * Does nothing once `isCurrent` turns false: another project was opened, or
 * this one closed, while reading. Never throws.
 */
export async function restoreTabs(folder: string, isCurrent: () => boolean) {
  // Same project reopened (still tracked).
  if (trackedFolder === folder) return;
  try {
    const saved = parseTabs(localStorage.getItem(openTabsKey(folder)));
    const editors: EditorState[] = [];
    const unread: UnreadTab[] = [];
    let activePosition = 0;

    for (const [pane, editor] of saved.entries()) {
      const files = (
        await Promise.all(
          editor.tabs.map((tab) =>
            readTab(folder, tab).catch((error) => {
              console.error(`Could not reopen ${tab.id}:`, error);
              unread.push({ tab, pane });
              return undefined;
            })
          )
        )
      ).filter((f): f is EditedFile => f !== undefined);
      if (files.length === 0) continue;
      const ids = files.map((f) => f.id);
      const openId =
        editor.openId && ids.includes(editor.openId) ? editor.openId : ids[0];
      if (editor.active) activePosition = editors.length;
      editors.push({
        editorIdx: 0, // assigned below
        editedFiles: files,
        openFileId: openId,
        openFileHistory: [...ids.filter((id) => id !== openId), openId],
      });
    }

    // Which files are conflicted is only known once git info has been read; wait
    // for it if a restored file's view depends on it.
    if (
      isCurrent() &&
      editors.some((ed) => ed.editedFiles.some((f) => hasConflictMarkers(f.content)))
    )
      await refreshGitInfo();

    if (!isCurrent()) return;

    if (unread.length > 0)
      addErrorMessage(
        `Could not reopen ${unread.map((u) => `"${u.tab.id}"`).join(", ")}. Will try again when the project is next opened.`,
        "warning"
      );

    if (editors.length > 0) {
      // Pane ids must not clash with panes opened while reading.
      const base = Math.max(
        Date.now(),
        ...store.getState().editorAPI.editors.map((ed) => ed.editorIdx + 1)
      );
      editors.forEach((ed, i) => (ed.editorIdx = base + i));
      const alreadyOpen = new Set(openFiles().map((f) => f.id));
      store.dispatch(
        restoreEditors({
          editors,
          activeEditorIdx: editors[activePosition].editorIdx,
        })
      );
      for (const tab of saved.flatMap((e) => e.tabs)) {
        if (alreadyOpen.has(tab.id)) continue;
        store.dispatch(setFileActiveViews({ fileId: tab.id, views: tab.views }));
        showSourceIfConflicted(tab.id);
      }
    }
    trackTabs(folder, unread);
  } catch (error) {
    // Not tracked: that would overwrite the remembered tabs.
    console.error("Could not restore open tabs:", error);
    if (isCurrent())
      addErrorMessage(
        `Could not restore open tabs: ${(error as Error).message}`,
        "warning"
      );
  }
}
