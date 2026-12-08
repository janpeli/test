import { Plugin, ProjectStructure } from "electron/src/project";
import {
  EditedFile,
  EditorModeType,
  addEditedFile,
  removeEditedFile,
  filesDeleted,
  setOpenFileId,
  reorderEditedFile,
  reorderEditedFileThisLast,
  addEditedFileInOtherView,
  setEditorActive,
  toggleFileActiveView,
  switchFileActiveView,
  ScrollPosition,
  updateFileScrollPositionForMode,
  setFilePaneSizes,
  setFileContent,
  setFileActiveProduct,
  markFormEdited,
  markFileSaved,
  setFileHistorySelection,
  setFileActiveViews,
  setFormStale,
} from "./editor-api.slice";
import { hasConflictMarkers, isConflictedFile } from "./conflict-markers.core";
import { viewsForConflictedFile } from "./reload-open-files.core";
import { store } from "@/app/store";
import { clearCanvasView } from "@/lib/canvas/canvas-view-store";
import { isCanvasFile } from "@/lib/canvas/is-canvas-file.core";
import { isExternalOpenFile } from "@/lib/external-files/external-file-types.core";
//import * as monaco from "monaco-editor";
import { IdefValues } from "@/features/Editor/utilities";
import { removeForm, updateFormData } from "./editor-forms.slice";
import { bumpFormSync, clearFormSync } from "./editor-form-sync.slice";
import {
  recordFormHistory,
  undoFormHistory,
  redoFormHistory,
  clearFormHistory,
} from "./editor-history.slice";
import { FieldValues } from "react-hook-form";
import { getObjVal } from "./utils";
import {
  findProjectStructureById,
  getPluginforFileID,
  getPluginRoot,
  isPluginFileId,
  normalizeFilename,
} from "../project-api/utils";
import yaml from "yaml";
import { applyFormToYaml } from "@/lib/yaml/apply-form-to-yaml.core";
import {
  addProjectStructure,
  removeProjectStructure,
  updatePlugin,
} from "../project-api/project-api.slice";
import { update_MAIN_SIDEBAR_TREES } from "../GUI-api/main-sidebar-api";
import { setIdProjectNode } from "../GUI-api/active-context.slice";
import { addErrorMessage } from "../GUI-api/status-panel-api";
import { openCloseUnsavedModal, openFileConflictModal } from "../GUI-api/modal-api";
import { refreshGitInfo } from "../git-api/git-api";

/**
 * Creates an EditedFile object.
 *
 * @param {string} id - The unique identifier for the file.
 * @param {string} name - The name of the file.
 * @param {string} content - The content of the file.
 * @param {string} plugin_uuid - The UUID of the plugin associated with the file.
 * @param {string} sufix - The file extension/suffix.
 * @param {EditorMode} [defaultMode="YAML"] - The default editor mode for the file (YAML or TEXT). Defaults to YAML.
 * @returns {EditedFile} The created EditedFile object.
 */
/**
 * Returns true if the object type identified by plugin_uuid + sufix declares at
 * least one product template, so the PRODUCT mode should be offered.
 */
const objectTypeHasProducts = (plugin_uuid: string, sufix: string): boolean => {
  const plugin = store
    .getState()
    .projectAPI.plugins?.find((p) => p.uuid === plugin_uuid);
  const baseObject = plugin?.base_objects.find((o) => o.sufix === sufix);
  return !!baseObject?.products?.length;
};

/**
 * Returns true if plugin_uuid + sufix resolves to an actual plugin schema
 * (a base_object definition, or the model schema for "mdl" files) — i.e.
 * whether a FORM view can be rendered at all. A generic text file (.txt,
 * .json, .csv, …) with no matching plugin schema returns false so it falls
 * back to SOURCE-only, the same as a .sql file.
 */
const objectTypeHasSchema = (plugin_uuid: string, sufix: string): boolean => {
  const plugin = store
    .getState()
    .projectAPI.plugins?.find((p) => p.uuid === plugin_uuid);
  if (!plugin) return false;
  if (sufix.toLocaleLowerCase() === "mdl") return !!plugin.model_schema;
  return !!plugin.base_objects.find((o) => o.sufix === sufix);
};

export const createEditedFile = (
  id: string,
  name: string,
  content: string,
  plugin_uuid: string,
  sufix: string
): EditedFile => {
  // Files inside the project's plugins/ directory are plugin definition files
  // (schemas, templates, products, config). Always open them in SOURCE-only mode
  // since they are YAML/Nunjucks source, not model data objects.
  if (isPluginFileId(id)) {
    return { id, name, content, plugin_uuid, sufix, activeViews: ["SOURCE"], modes: ["SOURCE"] };
  }

  const isCanvas = isCanvasFile(name, sufix);
  const isDrawio = !isCanvas && sufix.toLocaleLowerCase() === "drawio";
  const isDbml = !isCanvas && !isDrawio && sufix.toLocaleLowerCase() === "dbml";
  const isMarkdown =
    !isCanvas &&
    !isDrawio &&
    !isDbml &&
    ["md", "markdown"].includes(sufix.toLocaleLowerCase());
  // Object files get FORM (+ PRODUCT when declared) only when their type
  // actually has a plugin schema. SQL files, and any other text file with no
  // matching schema (.txt, .json, .csv, …), fall back to SOURCE-only.
  const isObject =
    !isCanvas &&
    !isDrawio &&
    !isDbml &&
    !isMarkdown &&
    objectTypeHasSchema(plugin_uuid, sufix);
  const objectModes: EditorModeType[] = ["SOURCE", "FORM"];
  if (isObject && objectTypeHasProducts(plugin_uuid, sufix)) {
    objectModes.push("PRODUCT");
  }
  const modes: EditorModeType[] = isCanvas
    ? ["SOURCE", "CANVAS"]
    : isDrawio
      ? ["SOURCE", "DRAWIO"]
      : isDbml
        ? ["SOURCE", "DBML"]
        : isMarkdown
          ? ["SOURCE", "MARKDOWN"]
          : isObject
            ? objectModes
            : ["SOURCE"];
  // drawio files open on the diagram alone — the raw XML pane is opt-in.
  const defaultViews: EditorModeType[] = isObject
    ? ["FORM"]
    : isDrawio
      ? ["DRAWIO"]
      : modes;
  // A file with git conflict markers opens on SOURCE: the form (and most
  // previews) cannot represent it until the conflict is resolved.
  const conflictViews = isConflictedFile(
    content,
    modes,
    id,
    store.getState().gitAPI.info?.conflicted,
  )
    ? (viewsForConflictedFile(defaultViews, modes) as EditorModeType[] | null)
    : null;
  return {
    id,
    name,
    content,
    plugin_uuid,
    sufix,
    activeViews: conflictViews ?? defaultViews,
    modes,
  };
};

/**
 * Sets which product is shown in the PRODUCT pane for a file.
 */
export const setActiveProduct = (fileId: string, productName: string) => {
  store.dispatch(setFileActiveProduct({ fileId, productName }));
};

export const toggleFileView = (fileId: string, view: EditorModeType) => {
  store.dispatch(toggleFileActiveView({ fileId, view }));
};

/**
 * Shows `view` when the editor is too narrow for a split (used instead of
 * toggling): an open view is brought to the front, a closed one replaces the
 * displayed view, so the split restored on widening keeps its size.
 */
export const switchFileView = (fileId: string, view: EditorModeType) => {
  store.dispatch(switchFileActiveView({ fileId, view }));
};

export const setPaneSizes = (
  fileId: string,
  sizes: Partial<Record<EditorModeType, number>>
) => {
  store.dispatch(setFilePaneSizes({ fileId, sizes }));
};

/**
 * Binary formats (Word/Excel/PowerPoint/PDF/…) aren't read into the editor —
 * they're handed off to the OS-default application instead. Returns true when
 * the file was handled this way (caller should stop, no EditedFile is added).
 */
const openExternallyIfApplicable = async (
  id: string,
  sufix: string
): Promise<boolean> => {
  if (!isExternalOpenFile(sufix)) return false;
  const projectFolder = store.getState().projectAPI.folderPath as string;
  const error = await window.project.openFileExternally({
    filePath: id,
    folderPath: projectFolder,
  });
  if (error) {
    addErrorMessage(`Could not open "${id}" in an external application: ${error}`, "error");
  }
  return true;
};

/**
 * Opens a file based on its ProjectStructure data. Reads the file content and adds it to the editor.
 *
 * @param {ProjectStructure} data - The ProjectStructure object containing file information.
 */
export const openFile = async (data: ProjectStructure) => {
  if (await openExternallyIfApplicable(data.id, data.sufix)) return;
  const projectFolder = store.getState().projectAPI.folderPath as string;
  const { content, mtimeMs } = await window.project.getFileContent({
    filePath: data.id,
    folderPath: projectFolder,
  });
  const { plugin_uuid, sufix } = findProjectStructureById(
    store.getState().projectAPI.projectStructure as ProjectStructure,
    data.id
  ) as ProjectStructure;
  const editedFile = createEditedFile(
    data.id,
    data.name,
    content,
    plugin_uuid as string,
    sufix
  );
  store.dispatch(addEditedFile({ ...editedFile, mtimeMs }));
};

/**
 * Retrieves the content of a file by its ID.
 *
 * @param {string} id - The ID of the file to retrieve content from.
 * @returns {Promise<string | undefined>} A promise that resolves to the file content or undefined if the project folder is not set.
 */
export const getFileContentById = async (id: string) => {
  const projectFolder = store.getState().projectAPI.folderPath;
  if (!projectFolder) return;
  const { content } = await window.project.getFileContent({
    filePath: id,
    folderPath: projectFolder,
  });
  return content;
};

/**
 * Opens a file in the editor by its ID. Reads the file content and adds it to the editor.
 *
 * @param {string} id - The ID of the file to open.
 */
export const openFileById = async (id: string) => {
  // get folder path
  const projectFolder = store.getState().projectAPI.folderPath;
  if (!projectFolder) return;
  // get project structure
  const projectStructure = store.getState().projectAPI.projectStructure;
  if (!projectStructure) return;
  // Look the file up before reading it: ids can go stale (file created or
  // deleted on disk after project open — e.g. a search result), and a miss
  // must not crash the caller.
  const structureNode = findProjectStructureById(projectStructure, id);
  if (!structureNode) {
    addErrorMessage(`File is not in the loaded project structure: ${id}`, "error");
    return;
  }
  const { plugin_uuid, sufix, name } = structureNode;
  if (await openExternallyIfApplicable(id, sufix)) return;
  const { content, mtimeMs } = await window.project.getFileContent({
    filePath: id,
    folderPath: projectFolder,
  });
  const editedFile = createEditedFile(
    id,
    name,
    content,
    plugin_uuid as string,
    sufix
  );
  store.dispatch(addEditedFile({ ...editedFile, mtimeMs }));
};

/**
 * Opens a file with its HISTORY view shown and `selection` selected: either
 * `"WORKTREE"` (uncommitted changes vs HEAD) or a commit hash. A hash that is
 * not in the file's loaded history is still diffed (at the file's current
 * path). The HISTORY view is made active, never toggled off when already
 * shown. No-op when the file can't be opened (stale id, external file).
 */
export const openFileHistory = async (
  fileId: string,
  selection: "WORKTREE" | string
): Promise<void> => {
  // An already-open file is just activated (no disk re-read); otherwise it is
  // opened normally.
  if (getEditedFileById(fileId)) store.dispatch(setOpenFileId(fileId));
  else await openFileById(fileId);
  if (!getEditedFileById(fileId)) return;
  store.dispatch(setFileHistorySelection({ fileId, selection, show: true }));
};

/**
 * Sets the entry selected in a file's HISTORY pane (`"WORKTREE"` or a hash);
 * `undefined` resets it to the pane's default.
 */
export const setHistorySelection = (
  fileId: string,
  selection: "WORKTREE" | string | undefined
) => {
  store.dispatch(setFileHistorySelection({ fileId, selection }));
};

/**
 * If the file is a plugin file, validates its content against the meta schema
 * and surfaces any issues in the status panel. Returns false when validation
 * produced errors so the caller can abort the save; warnings do not block.
 */
const validateAndReportPluginFile = async (
  fileId: string,
  content: string
): Promise<boolean> => {
  const result = await window.project.validatePluginFile({ filePath: fileId, content });
  result.errors.forEach((msg) => addErrorMessage(`Plugin [${fileId}]: ${msg}`, "error"));
  result.warnings.forEach((msg) => addErrorMessage(`Plugin [${fileId}]: ${msg}`, "warning"));
  return result.errors.length === 0;
};

/**
 * After a successful save of a plugin file, reloads the owning plugin from
 * disk into Redux so form schemas and products stay in sync with the edited files.
 */
const reloadPluginAfterSave = async (
  fileId: string,
  projectFolder: string
): Promise<void> => {
  const pluginDir = getPluginRoot(fileId);
  if (!pluginDir) return;
  try {
    const updated = await window.project.reloadPlugin({ pluginDir, folderPath: projectFolder });
    store.dispatch(updatePlugin(updated));
  } catch (error) {
    addErrorMessage((error as Error).message, "error");
  }
};

/** Finds an EditedFile by id across all editors. */
const getEditedFileById = (id: string): EditedFile | undefined => {
  for (const ed of store.getState().editorAPI.editors) {
    const file = ed.editedFiles.find((f) => f.id === id);
    if (file) return file;
  }
  return undefined;
};

/**
 * The live form data of a file, or undefined when it has none or the form is
 * stale (`formStale`: the content no longer parses into it, e.g. a pull
 * brought in conflict markers) — readers must then not use the pre-reload data.
 */
export const getLiveFormData = (id: string): IdefValues | undefined => {
  if (getEditedFileById(id)?.formStale) return undefined;
  return store.getState().editorForms[id];
};

/**
 * Parses content into the form store and bumps form-sync so an open
 * react-hook-form resets. Returns false (form untouched) on invalid YAML —
 * expected mid-typing; live-sync ignores it, the save path warns instead.
 */
const applyContentToForm = (id: string, content: string): boolean => {
  try {
    const parsed = yaml.parse(content);
    store.dispatch(updateFormData({ [id]: (parsed ?? {}) as IdefValues }));
    store.dispatch(bumpFormSync(id));
    if (getEditedFileById(id)?.formStale)
      store.dispatch(setFormStale({ fileId: id, stale: false }));
    return true;
  } catch {
    return false;
  }
};

// --- Live SOURCE <-> FORM sync -------------------------------------------------
// Keeps Monaco `content` and parsed `editorForms[id]` in step. Loop-safe:
//  - SOURCE->FORM (applyContentToForm) uses raw updateFormData, never the
//    FORM->SOURCE path (which hangs off the form-commit wrappers only).
//  - FORM->SOURCE (setFileContent without `fromSource`) is applied by Monaco via
//    bracketed pushEditOperations, suppressing its change event.

// Debounced SOURCE->FORM: coalesce per-keystroke Monaco changes, re-parse once
// typing pauses. Keyed per file.
const formSyncTimers = new Map<string, ReturnType<typeof setTimeout>>();
const FORM_SYNC_DEBOUNCE_MS = 250;

/** Cancels a pending SOURCE->FORM sync (e.g. a form edit has superseded it). */
const cancelFormSyncFromContent = (id: string) => {
  const t = formSyncTimers.get(id);
  if (t) {
    clearTimeout(t);
    formSyncTimers.delete(id);
  }
};

/**
 * Schedules a debounced SOURCE->FORM sync after a Monaco edit. No-op for files
 * with no form; invalid YAML mid-typing is ignored until the source parses again.
 */
export const scheduleFormSyncFromContent = (id: string) => {
  if (!(id in store.getState().editorForms)) return;
  cancelFormSyncFromContent(id);
  formSyncTimers.set(
    id,
    setTimeout(() => {
      formSyncTimers.delete(id);
      if (!(id in store.getState().editorForms)) return;
      const file = getEditedFileById(id);
      if (file) applyContentToForm(id, file.content);
    }, FORM_SYNC_DEBOUNCE_MS)
  );
};

/**
 * FORM->SOURCE: serializes the form into the file content so the Monaco pane
 * reflects a form edit immediately. Cancels any pending SOURCE->FORM sync so the
 * edit isn't overwritten by stale source. Patches the form data onto the
 * existing content so comments survive (`applyFormToYaml`); falls back to a
 * plain `yaml.stringify` (which drops comments) when the current content can't
 * be patched.
 */
const syncSourceFromForm = (id: string) => {
  cancelFormSyncFromContent(id);
  const data = store.getState().editorForms[id];
  if (data === undefined) return;
  const base = getEditedFileById(id)?.content ?? "";
  const content = applyFormToYaml(base, data) ?? yaml.stringify(data);
  store.dispatch(setFileContent({ fileId: id, content }));
};

/**
 * Writes an edited file to disk. The form (`editorForms[id]`) is normally the
 * source of truth, but when SOURCE is ahead (`contentDirty`) its content is
 * persisted and reconciled back into the form instead. Files with no form save
 * raw content.
 *
 * Optimistic concurrency: unless `force` is set, the file's last-known mtime is
 * sent as `expectedMtimeMs`. If the file changed on disk since it was opened or
 * last saved, the main process refuses the write and returns a conflict; we then
 * prompt the user (Overwrite / Cancel) rather than silently clobbering. New
 * files (`isNew`) have no on-disk baseline; for them the check is instead that
 * nothing exists at the path yet (`expectAbsent` — a pull or another tool may
 * have created the file meanwhile).
 *
 * @param {string} id - The ID of the file to save.
 * @param {boolean} force - Skip the external-change check (user chose Overwrite).
 * @returns {Promise<boolean>} True if the file was written to disk.
 */
const writeEditedFile = async (id: string, force: boolean) => {
  const projectFolder = store.getState().projectAPI.folderPath as string;
  const isPluginFile = isPluginFileId(id);

  const formExists = id in store.getState().editorForms;
  const file = getEditedFileById(id);
  // A stale form (content didn't parse into it) must never be serialized over
  // the content.
  const useSourceContent =
    !formExists || !!file?.contentDirty || !!file?.formStale;

  const formData = store.getState().editorForms[id];
  const content = useSourceContent
    ? file?.content
    : applyFormToYaml(file?.content ?? "", formData) ?? yaml.stringify(formData);
  if (content === undefined) return false;

  if (isPluginFile && !(await validateAndReportPluginFile(id, content))) return false;

  const expectedMtimeMs = force || file?.isNew ? undefined : file?.mtimeMs;
  const expectAbsent = !force && !!file?.isNew;

  const result = await window.project.saveFileContent({
    filePath: id,
    folderPath: projectFolder,
    content,
    expectedMtimeMs,
    expectAbsent,
  });

  if (!result.ok) {
    // The file changed on disk since we opened/last saved it. Ask before
    // overwriting; "Overwrite" re-runs this with force set.
    openFileConflictModal(id);
    return false;
  }

  store.dispatch(setFileContent({ fileId: id, content }));
  // Keep the form representation in step with content written from SOURCE.
  if (useSourceContent && formExists && !applyContentToForm(id, content)) {
    markFormStale(id);
    addErrorMessage(
      `Saved [${id}] but its content is not valid YAML, so the form view was not updated.`,
      "warning"
    );
  }
  store.dispatch(markFileSaved({ fileId: id, mtimeMs: result.mtimeMs }));
  if (isPluginFile) await reloadPluginAfterSave(id, projectFolder);
  refreshGitInfo();
  return true;
};

/**
 * Saves an edited file, prompting first if it changed on disk externally.
 * Conflict handling lives here so every caller (save shortcut, menu, model
 * creation) gets it.
 *
 * @param {string} id - The ID of the file to save.
 * @returns {Promise<boolean>} True if the file was saved successfully.
 */
export const saveEditedFile = (id: string) => writeEditedFile(id, false);

/**
 * Force-saves an edited file, bypassing the external-change check. Invoked by
 * the conflict modal's "Overwrite" action after the user confirms.
 */
export const overwriteEditedFile = (id: string) => writeEditedFile(id, true);

/**
 * Replaces an open, non-dirty file's content with what was just read from disk
 * (pull, branch switch, discard, external change — see reload-open-files.ts).
 *
 * - Content is applied with `setFileContent` *without* `fromSource`, so Monaco
 *   applies it as an external edit (bracketed `pushEditOperations`): its native
 *   undo stack survives and Ctrl+Z steps back to the pre-reload text.
 * - `markFileSaved` then clears the dirty flags and moves the save baseline
 *   (`mtimeMs`) to the disk copy.
 * - When the file has a form, the new content is parsed into `editorForms` and
 *   `formSync` is bumped (remount); the pre-reload form is pushed onto the FORM
 *   undo stack so FORM undo mirrors Monaco's. Content that does not parse
 *   (conflict markers, broken YAML) marks the form stale (`formStale`): the FORM
 *   pane shows a notice instead of the old form, save uses the content, and the
 *   FORM undo stack is cleared. Cleared once the content parses again.
 * - A file with conflict markers is switched to SOURCE.
 */
export const applyDiskContentToOpenFile = (
  id: string,
  content: string,
  mtimeMs: number
) => {
  cancelFormSyncFromContent(id);
  // A stale form no longer matched the content before this reload: it must
  // not become a FORM undo step (undo would write it over the reloaded text).
  const wasStale = getEditedFileById(id)?.formStale === true;
  store.dispatch(setFileContent({ fileId: id, content }));
  store.dispatch(markFileSaved({ fileId: id, mtimeMs }));
  const prevForm = store.getState().editorForms[id];
  if (prevForm !== undefined) {
    if (applyContentToForm(id, content)) {
      if (!wasStale)
        store.dispatch(recordFormHistory({ fileId: id, snapshot: prevForm }));
    } else {
      // The old form no longer matches the content: hide it (FORM shows a
      // conflict / invalid-YAML notice) so a form edit or save can't write
      // the pre-reload data back over the reloaded text.
      markFormStale(id);
      if (!hasConflictMarkers(content)) {
        const file = getEditedFileById(id);
        addErrorMessage(
          `Reloaded "${file?.name ?? id}" from disk but its content is not valid YAML; fix it in SOURCE to use the form again.`,
          "warning"
        );
      }
    }
  }
  showSourceIfConflicted(id);
};

/**
 * Flags the form as stale (content doesn't parse into it) and drops its undo
 * stack, so a FORM undo can't overwrite the content with an old form snapshot.
 * Monaco's own undo still steps back through the text.
 */
const markFormStale = (id: string) => {
  store.dispatch(setFormStale({ fileId: id, stale: true }));
  store.dispatch(clearFormHistory(id));
};

/** Refreshes only the save baseline of an open file (content unchanged on disk). */
export const setOpenFileMtime = (id: string, mtimeMs: number) => {
  const file = getEditedFileById(id);
  if (!file || file.isDirty) return;
  store.dispatch(markFileSaved({ fileId: id, mtimeMs }));
};

/**
 * Switches an open file to SOURCE (hiding FORM) when its content contains git
 * conflict markers. No-op otherwise.
 */
export const showSourceIfConflicted = (id: string) => {
  const file = getEditedFileById(id);
  if (
    !file ||
    !isConflictedFile(
      file.content,
      file.modes,
      id,
      store.getState().gitAPI.info?.conflicted,
    )
  )
    return;
  const views = viewsForConflictedFile(file.activeViews, file.modes);
  if (views)
    store.dispatch(
      setFileActiveViews({ fileId: id, views: views as EditorModeType[] })
    );
};

/**
 * Opens a file in another editor view by its ID.
 *
 * @param {string} id - The ID of the file to open in another view.
 */
export const openFileByIdInOtherView = async (id: string) => {
  const projectFolder = store.getState().projectAPI.folderPath;
  if (!projectFolder) return;
  const projectStructure = store.getState().projectAPI.projectStructure;
  if (!projectStructure) return;
  const { plugin_uuid, sufix, name } = findProjectStructureById(
    projectStructure,
    id
  ) as ProjectStructure;
  if (await openExternallyIfApplicable(id, sufix)) return;
  const { content, mtimeMs } = await window.project.getFileContent({
    filePath: id,
    folderPath: projectFolder,
  });
  const editedFile: EditedFile = createEditedFile(
    id,
    name,
    content,
    plugin_uuid as string,
    sufix
  );
  store.dispatch(addEditedFileInOtherView({ ...editedFile, mtimeMs }));
};

/**
 * Guarded close: prompts before discarding unsaved edits. If the file has
 * unsaved changes (`isDirty`) it opens the close-unsaved modal (Save / Don't
 * save / Cancel); otherwise it closes immediately. All UI close entry points
 * (tab ✕, mod+w, Header menu) go through here; `closeFile` is the force-close.
 *
 * @param {string} id - The ID of the file to close.
 */
export const requestCloseFile = (id: string) => {
  // A single close is never part of a bulk operation; drop any queue left
  // over from an interrupted one so it can't resurrect via this modal.
  clearPendingClose();
  const file = getEditedFileById(id);
  if (file?.isDirty) {
    openCloseUnsavedModal(id);
    return;
  }
  closeFile(id);
};

// Dirty files awaiting their turn in the close-unsaved modal during a bulk
// close (tab context menu: Close All / Close to the Left / Right). Transient
// UI-flow state, never rendered — same precedent as modal-api's
// `allowWindowClose`.
let pendingCloseQueue: string[] = [];

export const clearPendingClose = () => {
  pendingCloseQueue = [];
};

/**
 * Bulk guarded close: clean files close immediately; dirty files are queued
 * and prompted one-by-one via the close-unsaved modal (advanced from the
 * modal's handlers in modal-api.ts). Cancel there aborts the rest.
 */
export const requestCloseFiles = (ids: string[]) => {
  const dirty: string[] = [];
  for (const id of ids) {
    const file = getEditedFileById(id);
    if (!file) continue;
    if (file.isDirty) dirty.push(id);
    else closeFile(id);
  }
  if (dirty.length === 0) return;
  pendingCloseQueue = dirty.slice(1);
  openCloseUnsavedModal(dirty[0]);
};

/**
 * Opens the close-unsaved modal for the next queued dirty file, skipping any
 * that were closed or saved by other means meanwhile. Returns true if a
 * modal was opened (i.e. the bulk close is still in progress).
 */
export const advancePendingClose = (): boolean => {
  while (pendingCloseQueue.length > 0) {
    const id = pendingCloseQueue.shift() as string;
    const file = getEditedFileById(id);
    if (!file) continue;
    if (!file.isDirty) {
      closeFile(id);
      continue;
    }
    openCloseUnsavedModal(id);
    return true;
  }
  return false;
};

/**
 * Closes a file in the editor.
 *
 * @param {string} id - The ID of the file to close.
 */
export const closeFile = (id: string) => {
  // A file created this session but never saved has no on-disk counterpart, so
  // closing it discards it entirely rather than leaving a phantom tree node.
  const isNew = store
    .getState()
    .editorAPI.editors.some((ed) =>
      ed.editedFiles.some((file) => file.id === id && file.isNew)
    );

  cancelFormSyncFromContent(id);
  store.dispatch(removeEditedFile(id));
  store.dispatch(removeForm(id));
  store.dispatch(clearFormSync(id));
  store.dispatch(clearFormHistory(id));

  if (isNew) {
    store.dispatch(filesDeleted([id]));
    store.dispatch(removeProjectStructure(id));
    update_MAIN_SIDEBAR_TREES();
  }

  // Only drop the persisted canvas view once no editor pane still has the file
  // open (checked against the post-dispatch state).
  const stillOpen = store
    .getState()
    .editorAPI.editors.some((ed) =>
      ed.editedFiles.some((file) => file.id === id)
    );
  if (!stillOpen) clearCanvasView(id);
};

/**
 * Sets the active file in the editor.
 *
 * @param {string} id - The ID of the file to set as active.
 */
export const setActiveFile = (id: string) => {
  store.dispatch(setOpenFileId(id));
  store.dispatch(setIdProjectNode(id));
};

/**
 * Reorders files in the editor.
 *
 * @param {string} anchorID - The ID of the file to use as an anchor.
 * @param {string} movedID - The ID of the file to move.
 */
export const reorderFiles = (anchorID: string, movedID: string) => {
  store.dispatch(reorderEditedFile({ anchorID: anchorID, movedID: movedID }));
};

/**
 * Reorders a file to be last in a specific editor.
 *
 * @param {string} movedID - The ID of the file to move to the end.
 * @param {number} targetEditorIdx - The index of the editor to move the file within.
 */
export const reorderFilesThisLast = (
  movedID: string,
  targetEditorIdx: number
) => {
  store.dispatch(
    reorderEditedFileThisLast({ editorId: targetEditorIdx, movedID: movedID })
  );
};

/**
 * Sets the active editor by index.
 *
 * @param {number} editorIdx - The index of the editor to set as active.
 */
export const setActiveEditor = (editorIdx: number) => {
  if (store.getState().editorAPI.activeEditorIdx === editorIdx) return;
  store.dispatch(setEditorActive(editorIdx));
};

/**
 * Creates a new editor form data entry.
 *
 * @param {string} formID - The ID of the form to create data for.
 * @param {IdefValues} data - The initial data for the form.
 */
export const createEditorFormData = (formID: string, data: IdefValues) => {
  if (formID in store.getState().editorForms) return;
  store.dispatch(updateFormData({ [formID]: data }));
};

/**
 * Updates the editor form data for a specific form.
 *
 * @param {string} formID - The ID of the form to update.
 * @param {IdefValues} data - The new data for the form.
 */
export const updateEditorFormData = (formID: string, data: IdefValues) => {
  const prev = store.getState().editorForms[formID];
  if (prev !== undefined)
    store.dispatch(recordFormHistory({ fileId: formID, snapshot: prev }));
  store.dispatch(updateFormData({ [formID]: data }));
  store.dispatch(markFormEdited({ fileId: formID }));
  syncSourceFromForm(formID);
};

/**
 * Updates a specific value within an editor form data object based on a path.  Prevents dispatching if the value hasn't changed.
 *
 * @param {string} formID - The ID of the form to update.
 * @param {FieldValues} data - The complete form data containing the updated value.
 * @param {string} path - The path to the specific value within the form data object to update (e.g., "general.name").
 */
export const updateEditorFormDatabyPath = (
  formID: string,
  data: FieldValues,
  path: string
) => {
  if (!(formID in store.getState().editorForms)) return;
  const oldData = store.getState().editorForms[formID];

  const oldValue = getObjVal(oldData, path);
  const newValue = getObjVal(data, path);

  if (JSON.stringify(oldValue) === JSON.stringify(newValue)) {
    return; // Values are the same, no need to dispatch
  }

  // Record the pre-edit form as an undo step (fires on field blur, so each
  // changed field is one undo boundary).
  store.dispatch(recordFormHistory({ fileId: formID, snapshot: oldData }));
  store.dispatch(updateFormData({ [formID]: data }));
  store.dispatch(markFormEdited({ fileId: formID }));
  syncSourceFromForm(formID);
};

/**
 * Undo the last FORM edit: restores the previous snapshot and bumps formSync so
 * the open react-hook-form resets. No-op when nothing to undo. SOURCE text edits
 * are undone by Monaco's own native stack, not here.
 */
export const undoForm = (fileId: string) => {
  const state = store.getState();
  const history = state.editorHistory[fileId];
  if (!history || history.past.length === 0) return;
  const present = state.editorForms[fileId];
  const previous = history.past[history.past.length - 1];
  store.dispatch(undoFormHistory({ fileId, present }));
  store.dispatch(updateFormData({ [fileId]: previous }));
  store.dispatch(markFormEdited({ fileId }));
  store.dispatch(bumpFormSync(fileId));
  syncSourceFromForm(fileId);
};

/** Redo the last undone FORM edit for a file. Mirror of {@link undoForm}. */
export const redoForm = (fileId: string) => {
  const state = store.getState();
  const history = state.editorHistory[fileId];
  if (!history || history.future.length === 0) return;
  const present = state.editorForms[fileId];
  const next = history.future[history.future.length - 1];
  store.dispatch(redoFormHistory({ fileId, present }));
  store.dispatch(updateFormData({ [fileId]: next }));
  store.dispatch(markFormEdited({ fileId }));
  store.dispatch(bumpFormSync(fileId));
  syncSourceFromForm(fileId);
};

/**
 * Gets the current state of a form.
 *
 * @param {string} formId - The ID of the form to retrieve the state for.
 * @returns {IdefValues | undefined} The form's state, or undefined if the form doesn't exist.
 */
export const getFormState = (formId: string) => {
  const state = store.getState().editorForms;
  if (formId in state) return state[formId];
  return undefined;
};

/**
 * Creates a new file from the modal form data.
 */
export const createFileFromModal = () => {
  const { id } = store.getState().modalAPI;
  const { file_name, base_object_type, template } =
    store.getState().editorForms["create-object"];
  const normalizedFileName = normalizeFilename(file_name as string, {
    replacement: "_",
  });
  const projectStructure = store.getState().projectAPI.projectStructure;
  const plugin = getPluginforFileID(
    id as string,
    projectStructure as ProjectStructure,
    store.getState().projectAPI.plugins as Plugin[]
  );
  const extension =
    plugin && base_object_type
      ? (plugin.base_objects.find((obj) => obj.name === base_object_type)
          ?.sufix as string)
      : "";
  const newId = `${id}/${normalizedFileName}${
    extension ? "." + extension : ""
  }.yaml`;
  const name = `${normalizedFileName}${extension ? "." + extension : ""}`;
  const data: IdefValues = { general: { name: file_name, template: template } };
  const initialContent = yaml.stringify(data);
  const uuid = plugin?.uuid as string;

  // Check if the file already exists
  const existingProjectStructure = findProjectStructureById(
    projectStructure as ProjectStructure,
    newId
  );

  const fileAlreadyOpen = newId in store.getState().editorForms;

  if (existingProjectStructure || fileAlreadyOpen) {
    console.warn(`File with ID "${newId}" already exists.  Creation aborted.`);
    // Optionally, dispatch an action to show an error message to the user
    // store.dispatch(showErrorMessage("File already exists!"));
    return; // Do not proceed with file creation
  }

  const editedFile = createEditedFile(
    newId,
    name,
    initialContent,
    uuid,
    extension
  );

  const fileProjectStructure: ProjectStructure = {
    id: newId,
    isOpen: false,
    name,
    isFolder: false,
    isLeaf: true,
    sufix: extension,
    plugin_uuid: uuid,
  };

  store.dispatch(
    addProjectStructure({
      path: id as string,
      projectStructure: fileProjectStructure,
    })
  );
  store.dispatch(addEditedFile({ ...editedFile, isDirty: true, isNew: true }));
  store.dispatch(updateFormData({ [newId]: data }));
  update_MAIN_SIDEBAR_TREES();
};

export const updateFileScrollPos = (
  fileId: string,
  mode: EditorModeType,
  scrollPosition: ScrollPosition
) => {
  store.dispatch(updateFileScrollPositionForMode({ fileId, mode, scrollPosition }));
};

/** True if any open file (in any editor pane) has unsaved edits. */
export const hasUnsavedChanges = (): boolean =>
  store
    .getState()
    .editorAPI.editors.some((ed) => ed.editedFiles.some((f) => f.isDirty));
