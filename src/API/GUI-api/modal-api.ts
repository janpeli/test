import { store } from "@/app/store";
import { closeModal, openModal } from "./modal.slice";
import {
  createCanvasFileInParent,
  createDrawioFileInParent,
  createDbmlFileInParent,
  createFolderInParent,
  createMarkdownFileInParent,
  createSqlFileInParent,
  createModelInParent,
  deleteProjectNodes,
  getProjectStructurebyId,
  renameProjectNode,
} from "../project-api/project-api";
import { getFolderFromPath, PROJECT_ROOT_ID } from "../project-api/utils";
import { addErrorMessage } from "./status-panel-api";
import {
  advancePendingClose,
  clearPendingClose,
  closeFile,
  hasUnsavedChanges,
  overwriteEditedFile,
  saveEditedFile,
} from "../editor-api/editor-api";
import { CanvasSuffixKind } from "@/lib/canvas/canvas-suffix-options";

// Also clears any pending bulk-close queue: the dialog's generic dismiss
// paths (Escape, overlay click) land here rather than in cancelCloseFile, and
// dismissing the close-unsaved modal must abort the whole bulk operation.
// Harmless for every other modal type (the queue is empty outside bulk close).
export const closeModals = () => {
  clearPendingClose();
  // Dismissing a conflict that Save all is waiting on cancels the switch.
  if (store.getState().modalAPI.type === "file-conflict")
    takeConflictWaiter()?.(false);
  store.dispatch(closeModal());
};

export const openModals = async (type: string, id: string) => {
  const projectStructure = getProjectStructurebyId(id);
  if (!projectStructure) return [];
  store.dispatch(openModal({ type, id }));
};

export const openCreateObjectModal = async (id: string) => {
  const projectStructure = getProjectStructurebyId(id);
  if (!projectStructure) return;
  const path = projectStructure.isFolder
    ? projectStructure.id
    : getFolderFromPath(projectStructure.id);
  store.dispatch(openModal({ type: "create-object", id: path }));
};

export const openCreateProjectModal = async () => {
  store.dispatch(openModal({ type: "create-project", id: "" }));
};

export const openCreateFolderModal = async (id: string) => {
  // The Explorer's synthetic project root has no structure node of its own; a
  // folder created there becomes a new top-level model folder.
  if (id === PROJECT_ROOT_ID) {
    store.dispatch(openModal({ type: "create-folder", id }));
    return;
  }
  const projectStructure = getProjectStructurebyId(id);
  if (!projectStructure) return;
  const path = projectStructure.isFolder
    ? projectStructure.id
    : getFolderFromPath(projectStructure.id);
  store.dispatch(openModal({ type: "create-folder", id: path }));
};

export const openCreateModelModal = async (id: string) => {
  if (id === PROJECT_ROOT_ID) {
    store.dispatch(openModal({ type: "create-model", id }));
    return;
  }
  const projectStructure = getProjectStructurebyId(id);
  if (!projectStructure) return;
  if (projectStructure.plugin_uuid) {
    addErrorMessage("Cannot create a model inside another model.", "warning");
    return;
  }
  const path = projectStructure.isFolder
    ? projectStructure.id
    : getFolderFromPath(projectStructure.id);
  store.dispatch(openModal({ type: "create-model", id: path }));
};

export const openCreateMarkdownModal = async (id: string) => {
  const projectStructure = getProjectStructurebyId(id);
  if (!projectStructure) return;
  const path = projectStructure.isFolder
    ? projectStructure.id
    : getFolderFromPath(projectStructure.id);
  store.dispatch(openModal({ type: "create-markdown", id: path }));
};

export const createMarkdownFromModal = async (name: string) => {
  const { id } = store.getState().modalAPI;
  if (!id) return;
  createMarkdownFileInParent(name, id);
};

export const openCreateSqlModal = async (id: string) => {
  const projectStructure = getProjectStructurebyId(id);
  if (!projectStructure) return;
  const path = projectStructure.isFolder
    ? projectStructure.id
    : getFolderFromPath(projectStructure.id);
  store.dispatch(openModal({ type: "create-sql", id: path }));
};

export const createSqlFromModal = async (name: string) => {
  const { id } = store.getState().modalAPI;
  if (!id) return;
  createSqlFileInParent(name, id);
};

export const openCreateCanvasModal = async (id: string) => {
  const projectStructure = getProjectStructurebyId(id);
  if (!projectStructure) return;
  const path = projectStructure.isFolder
    ? projectStructure.id
    : getFolderFromPath(projectStructure.id);
  store.dispatch(openModal({ type: "create-canvas", id: path }));
};

export const createCanvasFromModal = async (
  name: string,
  suffixKind: CanvasSuffixKind
) => {
  const { id } = store.getState().modalAPI;
  if (!id) return;
  createCanvasFileInParent(name, id, suffixKind);
};

export const openCreateDrawioModal = async (id: string) => {
  const projectStructure = getProjectStructurebyId(id);
  if (!projectStructure) return;
  const path = projectStructure.isFolder
    ? projectStructure.id
    : getFolderFromPath(projectStructure.id);
  store.dispatch(openModal({ type: "create-drawio", id: path }));
};

export const createDrawioFromModal = async (name: string) => {
  const { id } = store.getState().modalAPI;
  if (!id) return;
  createDrawioFileInParent(name, id);
};

export const openCreateDbmlModal = async (id: string) => {
  const projectStructure = getProjectStructurebyId(id);
  if (!projectStructure) return;
  const path = projectStructure.isFolder
    ? projectStructure.id
    : getFolderFromPath(projectStructure.id);
  store.dispatch(openModal({ type: "create-dbml", id: path }));
};

export const createDbmlFromModal = async (name: string) => {
  const { id } = store.getState().modalAPI;
  if (!id) return;
  createDbmlFileInParent(name, id);
};

export const openAddPluginModal = async () => {
  store.dispatch(openModal({ type: "add-plugin", id: "" }));
};

// Static, read-only help modal for the Search panel. No target node, so id "".
export const openSearchHelpModal = async () => {
  store.dispatch(openModal({ type: "search-help", id: "" }));
};

// Folders and models — unlike files — may be created at the project root, so
// these accept PROJECT_ROOT_ID (the empty string) as a valid target.
export const createFolderFromModal = async (name: string) => {
  const { id } = store.getState().modalAPI;
  if (id === undefined) return;
  createFolderInParent(name, id);
};

export const createModelFromModal = async (name: string, uuid: string) => {
  const { id } = store.getState().modalAPI;
  if (id === undefined) return;
  createModelInParent(name, uuid, id);
};

export const openRenameModal = async (id: string) => {
  const projectStructure = getProjectStructurebyId(id);
  if (!projectStructure) return;
  if (projectStructure.sufix === "mdl") {
    addErrorMessage("Config files cannot be renamed.", "error");
    return;
  }
  store.dispatch(openModal({ type: "rename", id }));
};

export const renameFromModal = async (newStem: string) => {
  const { id } = store.getState().modalAPI;
  if (!id) return;
  renameProjectNode(id, newStem);
};

export const openDeleteModal = async (ids: string[]) => {
  if (ids.length === 0) return;
  const existing = ids.filter((id) => !!getProjectStructurebyId(id));
  if (existing.length === 0) return;
  store.dispatch(openModal({ type: "delete-confirm", ids: existing }));
};

export const deleteFromModal = async () => {
  const { ids } = store.getState().modalAPI;
  if (!ids || ids.length === 0) return;
  await deleteProjectNodes(ids);
};

// One-shot bypass for the beforeunload guard: set right before the retried
// window.close() so it isn't blocked again by its own unsaved-changes check.
let allowWindowClose = false;

export const canCloseWindow = () => allowWindowClose;

// What the open window-close (unsaved-changes) modal is about.
let windowCloseReasons: { unsaved: boolean; busyTerminals: string[] } = {
  unsaved: false,
  busyTerminals: [],
};
export const getWindowCloseReasons = () => windowCloseReasons;

export const openUnsavedChangesModal = async (
  reasons: { unsaved: boolean; busyTerminals: string[] } = {
    unsaved: true,
    busyTerminals: [],
  }
) => {
  windowCloseReasons = reasons;
  store.dispatch(openModal({ type: "unsaved-changes", id: "" }));
};

export const closeWithoutSaving = () => {
  allowWindowClose = true;
  closeModals();
  window.close();
};

// Shown by saveEditedFile when the target file changed on disk since it was
// opened. The modal id is the file id to overwrite.
export const openFileConflictModal = (fileId: string) => {
  store.dispatch(openModal({ type: "file-conflict", id: fileId }));
};

export const overwriteFromConflictModal = async () => {
  const { id } = store.getState().modalAPI;
  const waiter = takeConflictWaiter();
  closeModals();
  const saved = id ? await overwriteEditedFile(id) : false;
  waiter?.(saved);
};

// Shown by requestCloseFile when closing a file with unsaved edits. The modal
// id is the file id being closed.
export const openCloseUnsavedModal = (fileId: string) => {
  store.dispatch(openModal({ type: "close-unsaved", id: fileId }));
};

// Close-first ordering (vs. closing the modal first): when a bulk close has
// more dirty files queued, advancePendingClose reopens the modal for the next
// one; both dispatches batch in one handler so the dialog stays open and just
// shows the next file name instead of flapping closed and open.
export const discardAndCloseFile = () => {
  const { id } = store.getState().modalAPI;
  if (id) closeFile(id);
  if (!advancePendingClose()) closeModals();
};

export const saveAndCloseFile = async () => {
  const { id } = store.getState().modalAPI;
  if (!id) {
    closeModals();
    return;
  }
  const ok = await saveEditedFile(id);
  if (ok) {
    closeFile(id);
    if (!advancePendingClose()) closeModals();
  } else {
    // The save failed (e.g. the file changed on disk) and saveEditedFile has
    // already opened the file-conflict modal, replacing this one. Leave the
    // file open and abandon the rest of any bulk close so the user can
    // resolve the conflict first.
    clearPendingClose();
  }
};

/**
 * Cancel button of the close-unsaved modal. Aborts the whole bulk close (if
 * any): "Cancel" means "stop, let me look", so the remaining dirty files are
 * not prompted for.
 */
export const cancelCloseFile = () => {
  clearPendingClose();
  closeModals();
};

// --- Closing / switching projects with unsaved edits ------------------------------------

const SWITCH_PROJECT = "switch-project";
// Modals that belong to a flow still in progress (a queued bulk close, a save
// waiting on a conflict, the window close prompt, another switch). Closing or
// switching the project over one of them would leave that flow half done.
const BUSY_MODALS: ReadonlySet<string> = new Set([
  SWITCH_PROJECT,
  "close-unsaved",
  "file-conflict",
  "unsaved-changes",
]);

type LeavePrompt = {
  settle: (leave: boolean) => void;
  // "prompt": the modal is showing and its going away means Cancel.
  // "saving": Save all owns the outcome (a conflict may take the modal over).
  phase: "prompt" | "saving";
};
let leavePrompt: LeavePrompt | null = null;
let promptCount = 0;
// What the open switch-project modal is about (read by the modal).
let leaveReasons: { unsaved: boolean; busyTerminals: string[] } = {
  unsaved: false,
  busyTerminals: [],
};
export const getLeaveReasons = () => leaveReasons;

// Waiting for the user to resolve a file conflict hit by Save all. Called with
// true once the file was overwritten, false when the conflict was cancelled.
let conflictWaiter: ((saved: boolean) => void) | null = null;
const takeConflictWaiter = () => {
  const waiter = conflictWaiter;
  conflictWaiter = null;
  return waiter;
};

/**
 * Asks what to do with unsaved edits before the open project is closed or
 * replaced by another (Save all / Don't save / Cancel), and warns about
 * `busyTerminals` (programs still running in its terminals, which leaving
 * kills). Resolves true when it may go.
 * Refused (false, with a message) while another such flow is in progress:
 * the user finishes that one first.
 * The modal going away any other way than its buttons (Escape, replaced by
 * another modal) counts as Cancel. A file conflict during Save all does not:
 * once it is resolved by Overwrite, the remaining files are saved and the
 * project is left; cancelling it cancels.
 */
export const confirmLeaveProject = (
  busyTerminals: string[] = []
): Promise<boolean> => {
  const { isOpen, type } = store.getState().modalAPI;
  if (leavePrompt || conflictWaiter || (isOpen && BUSY_MODALS.has(type))) {
    addErrorMessage(
      "Finish the open dialog before closing or switching the project.",
      "warning"
    );
    return Promise.resolve(false);
  }
  const unsaved = hasUnsavedChanges();
  if (!unsaved && busyTerminals.length === 0) return Promise.resolve(true);
  leaveReasons = { unsaved, busyTerminals };
  return new Promise((resolve) => {
    store.dispatch(
      openModal({ type: SWITCH_PROJECT, id: String(++promptCount) })
    );
    const unsubscribe = store.subscribe(() => {
      if (prompt.phase !== "prompt") return;
      const { isOpen, type } = store.getState().modalAPI;
      if (!isOpen || type !== SWITCH_PROJECT) prompt.settle(false);
    });
    const prompt: LeavePrompt = {
      phase: "prompt",
      settle: (leave) => {
        if (leavePrompt !== prompt) return;
        leavePrompt = null;
        unsubscribe();
        resolve(leave);
      },
    };
    leavePrompt = prompt;
  });
};

export const discardAndSwitchProject = () => {
  leavePrompt?.settle(true);
  closeModals();
};

export const saveAllAndSwitchProject = async () => {
  const prompt = leavePrompt;
  if (!prompt || prompt.phase !== "prompt") return;
  prompt.phase = "saving";
  const dirty = store
    .getState()
    .editorAPI.editors.flatMap((ed) => ed.editedFiles)
    .filter((f) => f.isDirty);
  let ok = true;
  try {
    for (const [i, file] of dirty.entries()) {
      ok = await saveEditedFile(file.id);
      if (ok) continue;
      const { isOpen, type, id } = store.getState().modalAPI;
      if (!(isOpen && type === "file-conflict" && id === file.id)) break;
      // The conflict modal took over; carry on once the user resolves it.
      ok = await new Promise<boolean>((resolve) => (conflictWaiter = resolve));
      if (!ok) {
        const left = dirty.length - i;
        addErrorMessage(
          `Project was not closed: ${left} file${left === 1 ? "" : "s"} still unsaved.`,
          "warning"
        );
        break;
      }
    }
  } catch (error) {
    ok = false;
    addErrorMessage((error as Error).message, "error");
  }
  prompt.settle(ok);
  if (store.getState().modalAPI.type === SWITCH_PROJECT) closeModals();
};
