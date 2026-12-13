import { createSlice } from "@reduxjs/toolkit";
import reducers from "./editor-api.reducers";
import type { CompareTarget } from "@/features/Editor/compare/compare.core";

export interface EditorApiState {
  editors: EditorState[];
  activeEditorIdx: number | undefined;
  openEditorHistory: number[];
}

export interface EditorState {
  openFileId: string | undefined;
  editedFiles: EditedFile[];
  openFileHistory: string[];
  editorIdx: number;
}

export type EditorModeType =
  | "SOURCE"
  | "FORM"
  | "MARKDOWN"
  | "PRODUCT"
  | "CANVAS"
  | "DRAWIO"
  | "DBML"
  | "HISTORY"
  | "COMPARE";

export interface ScrollPosition {
  scrollTop: number;
  scrollLeft: number;
}

export interface EditedFile {
  id: string;
  name: string;
  content: string;
  path?: string;
  modes?: EditorModeType[];
  models?: Record<string, string>;
  plugin_uuid: string;
  sufix: string;
  activeViews: EditorModeType[];
  scrollPositions?: Partial<Record<EditorModeType, ScrollPosition>>;
  // Per-view flex-grow weights for the horizontal split. A view absent from the
  // map defaults to weight 1. Adjacent panes are resized by transferring weight
  // between the two neighbours, leaving every other pane's width untouched.
  paneSizes?: Partial<Record<EditorModeType, number>>;
  // Name of the product currently shown in the PRODUCT pane. Defaults to the
  // first product of the object type when the pane is first opened.
  activeProductName?: string;
  // True when the file has edits not yet written to disk. Set on source/form
  // edits, cleared on a successful save. Drives the italic tab name.
  isDirty?: boolean;
  // True when the SOURCE (Monaco) content is ahead of the parsed form data in
  // `editorForms[id]`. Set by Monaco edits (setFileContent `fromSource`), cleared
  // by markFormEdited and markFileSaved; saveEditedFile reads it to choose the
  // content over the serialized form.
  contentDirty?: boolean;
  // True when the file has been created in this session but never persisted to
  // disk. Cleared on the first successful save. Closing a still-new file
  // discards it entirely (removed from the project structure / treeview).
  isNew?: boolean;
  // Last-known on-disk modification time (ms). Set when the file is read from
  // disk and refreshed after every successful save. Sent back as
  // `expectedMtimeMs` on save so the main process can detect external changes.
  mtimeMs?: number;
  // Entry selected in the HISTORY pane: "WORKTREE" (uncommitted changes) or a
  // commit hash. Undefined until the pane picks its default (worktree when the
  // file has changes, else the newest commit). Set by openFileHistory().
  historySelection?: "WORKTREE" | string;
  // Left side of the COMPARE pane (the right side is this file's live
  // content). Set by the compare-api actions together with showing the pane.
  compareTarget?: CompareTarget;
  // True when `editorForms[id]` no longer reflects the content and the content
  // doesn't parse (set when a reload from disk or a SOURCE save brings in
  // invalid YAML). The FORM pane shows a notice instead of the stale form, and
  // save uses the content. Cleared once the content parses into the form again.
  formStale?: boolean;
}

export interface Reorder {
  anchorID: string;
  movedID: string;
}

export interface ReorderLast {
  editorId: number;
  movedID: string;
}

export const initialState: EditorApiState = {
  editors: [],
  activeEditorIdx: undefined,
  openEditorHistory: [],
};

export const editorAPISlice = createSlice({
  name: "editorAPI",
  initialState,
  reducers: reducers,
});

export const {
  setEditorActive,
  setOpenFileId,
  addEditedFile,
  removeEditedFile,
  filesDeleted,
  reorderEditedFile,
  reorderEditedFileThisLast,
  closeEditor,
  restoreEditors,
  addEditedFileInOtherView,
  toggleFileActiveView,
  switchFileActiveView,
  setFileActiveViews,
  setFileCompareTarget,
  updateFileScrollPositionForMode,
  setFilePaneSizes,
  setFileContent,
  updateEditedFileId,
  setFileActiveProduct,
  setFileDirty,
  markFormEdited,
  markFileSaved,
  setFileHistorySelection,
  setFormStale,
} = editorAPISlice.actions;

export default editorAPISlice.reducer;
