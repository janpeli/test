import { PayloadAction } from "@reduxjs/toolkit";
import {
  EditedFile,
  EditorApiState,
  EditorModeType,
  EditorState,
  initialState,
  Reorder,
  ReorderLast,
  ScrollPosition,
} from "./editor-api.slice";
import { focusView, switchToView } from "@/lib/pane-layout.core";
import type { CompareTarget } from "@/features/Editor/compare/compare.core";
import { rewriteIdOnRename } from "./compare-paths.core";
import { mergeEditors } from "./open-tabs.core";

//HELPER FUNCTIONS
function createEditor(): EditorState {
  return {
    openFileId: undefined,
    editedFiles: [],
    openFileHistory: [],
    editorIdx: new Date().valueOf(),
  };
}

// Push onto the MRU stack, collapsing consecutive duplicates so re-activating
// the already-active file doesn't bloat the history. On an empty stack the
// `[-1]` read is `undefined`, so the first file is always pushed.
function addOpenFileHistory(openFileHistory: string[], openFileId: string) {
  const isLastFile =
    openFileHistory[openFileHistory.length - 1] === openFileId;
  if (!isLastFile) openFileHistory.push(openFileId);
}

// Twin of addOpenFileHistory for the global MRU stack of editor panes: push,
// collapsing consecutive duplicates so re-activating the already-active pane
// doesn't bloat the history. Empty stack reads `[-1]` as undefined, so the
// first pane is always pushed.
function addOpenEditorHistory(state: EditorApiState, editorIdx: number) {
  const isLastEditor =
    state.openEditorHistory[state.openEditorHistory.length - 1] === editorIdx;
  if (!isLastEditor) state.openEditorHistory.push(editorIdx);
}

function cleanOpenEditorHistory(state: EditorApiState): number[] {
  const validEditorIndices = new Set(
    state.editors.map((editor) => editor.editorIdx)
  );

  return state.openEditorHistory.filter((idx) => validEditorIndices.has(idx));
}

function getActiveEditor(state: EditorApiState) {
  state.activeEditorIdx = state.activeEditorIdx
    ? state.activeEditorIdx
    : state.editors[0].editorIdx;
  const editor = state.editors.find(
    (ed) => ed.editorIdx === state.activeEditorIdx
  );
  return editor as EditorState;
}

function getEditorForFile(editors: EditorState[], openFileId: string) {
  return editors.find((editor) => {
    return editor.editedFiles.some((file) => file.id === openFileId);
  });
}

function setFileActive(editor: EditorState, openFileId: string) {
  editor.openFileId = openFileId;
  addOpenFileHistory(editor.openFileHistory, openFileId);
}

function setEditorActive(state: EditorApiState, editorIdx: number) {
  if (state.activeEditorIdx !== editorIdx) state.activeEditorIdx = editorIdx;
  addOpenEditorHistory(state, editorIdx);
}

function clearFromOpenFileHistory(editor: EditorState, fileId: string) {
  editor.openFileHistory = editor.openFileHistory.filter((id) => id !== fileId);
}

// Fall back to the most-recently-used still-open file. The closed file has
// already been stripped from openFileHistory by clearFromOpenFileHistory, so
// the tail is the previous file. Peek it (don't pop): the file we switch to is
// still open and must stay on the stack. Popping it here left it active but
// absent from history, so a later close of another tab had nothing to fall back
// to and the editor went blank even though tabs remained.
function openLastFromOpenFileHistory(editor: EditorState) {
  editor.openFileId =
    editor.openFileHistory[editor.openFileHistory.length - 1];
}

function clearEmptyEditors(editors: EditorState[]): EditorState[] {
  return editors.filter((editor) => {
    return !(editor.editedFiles.length === 0);
  });
}

function getValidIndex(state: EditorApiState) {
  if (!state.activeEditorIdx && state.editors[0])
    return state.editors[0].editorIdx;
  if (!state.activeEditorIdx && !state.editors[0]) return undefined;
  if (state.editors.some((ed) => ed.editorIdx === state.activeEditorIdx))
    return state.activeEditorIdx;
  // The active pane was removed; fall back to the most-recently-used surviving
  // pane. cleanOpenEditorHistory (called just before) has already pruned dead
  // indices, so the tail is valid. Peek, don't pop (twin of the file-history
  // fix): the pane we switch to must stay on the stack, or a later pane close
  // has nothing to fall back to and activeEditorIdx goes undefined (blank).
  return state.openEditorHistory[state.openEditorHistory.length - 1];
}

// REDUCERS
const reducers = {
  setEditorActive: (state: EditorApiState, action: PayloadAction<number>) => {
    setEditorActive(state, action.payload);
  },
  setOpenFileId: (state: EditorApiState, action: PayloadAction<string>) => {
    let found = 0;
    for (const editor of state.editors) {
      if (editor.editedFiles.some((file) => file.id === action.payload)) {
        setFileActive(editor, action.payload);
        setEditorActive(state, editor.editorIdx);
        found += 1;
      }
    }
    if (!found) {
      throw new Error(`File ${action.payload} can not be opened`);
    }
  },
  addEditedFile: (state: EditorApiState, action: PayloadAction<EditedFile>) => {
    if (!state.editors.length) {
      state.editors.push(createEditor());
      setEditorActive(state, state.editors[0].editorIdx);
    }

    const existingEditor = getEditorForFile(state.editors, action.payload.id);
    if (existingEditor) {
      setFileActive(existingEditor, action.payload.id);
      setEditorActive(state, existingEditor.editorIdx);
    } else {
      const editor = getActiveEditor(state);
      editor.editedFiles.push(action.payload);
      setFileActive(editor, action.payload.id);
    }
  },
  // toto musime zmenit neskor
  addEditedFileInOtherView: (
    state: EditorApiState,
    action: PayloadAction<EditedFile>
  ) => {
    const existingEditor = getEditorForFile(state.editors, action.payload.id);
    if (existingEditor) {
      setFileActive(existingEditor, action.payload.id);
      setEditorActive(state, existingEditor.editorIdx);
      return;
    } else {
      const editor = createEditor();
      state.editors.push(editor);

      editor.editedFiles.push(action.payload);
      setFileActive(editor, action.payload.id);
      setEditorActive(state, editor.editorIdx);
    }
  },
  // A file no longer exists on disk (deleted, or a never-saved file closed):
  // files comparing against it lose their target. A plain tab close does NOT
  // dispatch this — a closed target is still read from disk by CompareEditor.
  filesDeleted: (state: EditorApiState, action: PayloadAction<string[]>) => {
    const gone = new Set(action.payload);
    for (const editor of state.editors) {
      for (const file of editor.editedFiles) {
        if (
          file.compareTarget?.kind === "file" &&
          gone.has(file.compareTarget.fileId)
        )
          file.compareTarget = undefined;
      }
    }
  },
  removeEditedFile: (state: EditorApiState, action: PayloadAction<string>) => {
    for (const editor of state.editors) {
      if (editor.editedFiles.some((file) => file.id === action.payload)) {
        // filter out the file from editor
        editor.editedFiles = editor.editedFiles.filter(
          (file) => file.id !== action.payload
        );
        clearFromOpenFileHistory(editor, action.payload);
        if (editor.openFileId == action.payload) {
          openLastFromOpenFileHistory(editor);
        }
        if (!editor.editedFiles.length) {
          setEditorActive(state, editor.editorIdx);
        }
      }
    }

    state.editors = clearEmptyEditors(state.editors);
    state.openEditorHistory = cleanOpenEditorHistory(state);
    state.activeEditorIdx = getValidIndex(state);
  },
  reorderEditedFile: (
    state: EditorApiState,
    action: PayloadAction<Reorder>
  ) => {
    const { anchorID, movedID } = action.payload;
    const editorMoved = getEditorForFile(state.editors, movedID);
    const editorAnchor = getEditorForFile(state.editors, anchorID);

    if (!editorMoved || !editorAnchor) return;

    // Find indices of both files
    const movedIndex = editorMoved.editedFiles.findIndex(
      (file) => file.id === movedID
    );
    const anchorIndex = editorAnchor.editedFiles.findIndex(
      (file) => file.id === anchorID
    );

    // Return original state if either file is not found
    if (movedIndex === -1 || anchorIndex === -1) {
      return;
    }

    // Remove the moved file from its current position
    const [movedFile] = editorMoved.editedFiles.splice(movedIndex, 1);

    // Calculate the new insertion index
    // If the moved file was before the anchor, we need to adjust the anchor index
    const adjustedAnchorIndex = editorAnchor.editedFiles.findIndex(
      (file) => file.id === anchorID
    );

    // Insert the moved file before the anchor
    editorAnchor.editedFiles.splice(adjustedAnchorIndex, 0, movedFile);

    state.activeEditorIdx = editorAnchor.editorIdx;

    if (editorMoved !== editorAnchor) {
      clearFromOpenFileHistory(editorMoved, movedID);
      if (editorMoved.openFileId === movedID) {
        openLastFromOpenFileHistory(editorMoved);
      }
      state.editors = clearEmptyEditors(state.editors);
      state.openEditorHistory = cleanOpenEditorHistory(state);
    }
  },
  reorderEditedFileThisLast: (
    state: EditorApiState,
    action: PayloadAction<ReorderLast>
  ) => {
    const { editorId, movedID } = action.payload;
    const editorMoved = getEditorForFile(state.editors, movedID);
    const editorAnchor = state.editors.find((ed) => ed.editorIdx === editorId);

    if (!editorAnchor || !editorMoved) return;

    // Find indices of both files
    const movedIndex = editorMoved.editedFiles.findIndex(
      (file) => file.id === movedID
    );

    // Return original state if  file is not found
    if (movedIndex === -1) return;

    // Remove the moved file from its current position
    const [movedFile] = editorMoved.editedFiles.splice(movedIndex, 1);

    // Insert the moved file before the anchor
    editorAnchor.editedFiles.push(movedFile);

    state.activeEditorIdx = editorId;

    if (editorMoved !== editorAnchor) {
      clearFromOpenFileHistory(editorMoved, movedID);
      if (editorMoved.openFileId === movedID) {
        openLastFromOpenFileHistory(editorMoved);
      }
      state.editors = clearEmptyEditors(state.editors);
      state.openEditorHistory = cleanOpenEditorHistory(state);
    }
  },
  closeEditor: (state: EditorApiState) => {
    Object.entries(initialState).forEach(([key, value]) => {
      state[key as keyof EditorApiState] = value;
    });
  },
  // Adds the editors remembered from the last session to any already open.
  restoreEditors: (
    state: EditorApiState,
    action: PayloadAction<{ editors: EditorState[]; activeEditorIdx?: number }>
  ) => {
    const merged = mergeEditors(state, action.payload);
    state.editors = merged.editors;
    // Every restored pane goes on the MRU stack, below the ones already used:
    // closing the active pane must have a pane to fall back to.
    const used = new Set(state.openEditorHistory);
    state.openEditorHistory = [
      ...merged.editors.map((ed) => ed.editorIdx).filter((idx) => !used.has(idx)),
      ...state.openEditorHistory,
    ];
    if (merged.activeEditorIdx !== undefined)
      setEditorActive(state, merged.activeEditorIdx);
  },
  toggleFileActiveView: (
    state: EditorApiState,
    action: PayloadAction<{ fileId: string; view: EditorModeType }>
  ) => {
    const { fileId, view } = action.payload;
    for (const editor of state.editors) {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        const idx = file.activeViews.indexOf(view);
        if (idx !== -1) {
          if (file.activeViews.length === 1) return; // no-op: last active view
          file.activeViews.splice(idx, 1);
        } else {
          file.activeViews.push(view);
        }
        break;
      }
    }
  },
  // Replaces a file's active views wholesale (e.g. conflicted files forced to
  // SOURCE). Views the file has no mode for are dropped; an empty result is
  // ignored — there must always be a view on screen.
  setFileActiveViews: (
    state: EditorApiState,
    action: PayloadAction<{ fileId: string; views: EditorModeType[] }>
  ) => {
    const { fileId, views } = action.payload;
    for (const editor of state.editors) {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        // HISTORY/COMPARE are toggled per file and never part of `modes`.
        const next = views.filter(
          (v) =>
            v === "HISTORY" ||
            v === "COMPARE" ||
            !file.modes ||
            file.modes.includes(v)
        );
        if (next.length > 0) file.activeViews = next;
        break;
      }
    }
  },
  // Narrow-editor view switch (see `switchToView`): makes `view` the displayed
  // view — brought to the front if open, otherwise replacing the displayed one.
  switchFileActiveView: (
    state: EditorApiState,
    action: PayloadAction<{ fileId: string; view: EditorModeType }>
  ) => {
    const { fileId, view } = action.payload;
    for (const editor of state.editors) {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        const next = switchToView(file.activeViews, view);
        if (next !== file.activeViews) file.activeViews = [...next];
        break;
      }
    }
  },
  updateFileScrollPositionForMode: (
    state: EditorApiState,
    action: PayloadAction<{
      fileId: string;
      mode: EditorModeType;
      scrollPosition: ScrollPosition;
    }>
  ) => {
    const { fileId, mode, scrollPosition } = action.payload;
    state.editors.forEach((editor) => {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        const current = file.scrollPositions?.[mode];
        if (
          current?.scrollTop === scrollPosition.scrollTop &&
          current?.scrollLeft === scrollPosition.scrollLeft
        ) {
          return;
        }
        if (!file.scrollPositions) file.scrollPositions = {};
        file.scrollPositions[mode] = scrollPosition;
      }
    });
  },
  setFilePaneSizes: (
    state: EditorApiState,
    action: PayloadAction<{
      fileId: string;
      sizes: Partial<Record<EditorModeType, number>>;
    }>
  ) => {
    const { fileId, sizes } = action.payload;
    for (const editor of state.editors) {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        file.paneSizes = { ...file.paneSizes, ...sizes };
        break;
      }
    }
  },
  setFileActiveProduct: (
    state: EditorApiState,
    action: PayloadAction<{ fileId: string; productName: string }>
  ) => {
    const { fileId, productName } = action.payload;
    for (const editor of state.editors) {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        file.activeProductName = productName;
        break;
      }
    }
  },
  // Sets the HISTORY pane's selected entry (undefined = back to the default).
  // `show` also makes the HISTORY view active (never toggles it off when
  // already shown).
  setFileHistorySelection: (
    state: EditorApiState,
    action: PayloadAction<{
      fileId: string;
      selection: "WORKTREE" | string | undefined;
      show?: boolean;
    }>
  ) => {
    const { fileId, selection, show } = action.payload;
    for (const editor of state.editors) {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        file.historySelection = selection;
        // Make HISTORY the most recently opened view, so it is the one shown
        // when the editor is too narrow for a split (see pane-layout.core).
        // Added, not swapped in: closing it brings back the previous view.
        if (show) file.activeViews = [...focusView(file.activeViews, "HISTORY")];
        break;
      }
    }
  },
  // Sets what the COMPARE pane compares the file against and makes COMPARE
  // the most recently opened view (the one shown when the editor is narrow).
  // Added, not swapped in: closing it brings back the previous view.
  setFileCompareTarget: (
    state: EditorApiState,
    action: PayloadAction<{ fileId: string; target: CompareTarget }>
  ) => {
    const { fileId, target } = action.payload;
    for (const editor of state.editors) {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        file.compareTarget = target;
        file.activeViews = [...focusView(file.activeViews, "COMPARE")];
        break;
      }
    }
  },
  setFileContent: (
    state: EditorApiState,
    action: PayloadAction<{ fileId: string; content: string; fromSource?: boolean }>
  ) => {
    const { fileId, content, fromSource } = action.payload;

    // Find the file across all editors
    for (const editor of state.editors) {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        file.content = content;
        file.isDirty = true;
        // Only a genuine Monaco edit (fromSource) marks the source ahead of the
        // form; programmatic writes omit it so they aren't flagged as user edits.
        if (fromSource) file.contentDirty = true;
        break;
      }
    }
  },
  setFileDirty: (
    state: EditorApiState,
    action: PayloadAction<{ fileId: string; isDirty: boolean }>
  ) => {
    const { fileId, isDirty } = action.payload;
    for (const editor of state.editors) {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        file.isDirty = isDirty;
        break;
      }
    }
  },
  // A form edit makes the form the latest edit: mark dirty and clear contentDirty
  // so the next save serializes the form, not the now-stale Monaco content.
  markFormEdited: (
    state: EditorApiState,
    action: PayloadAction<{ fileId: string }>
  ) => {
    const { fileId } = action.payload;
    for (const editor of state.editors) {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        file.isDirty = true;
        file.contentDirty = false;
        break;
      }
    }
  },
  setFormStale: (
    state: EditorApiState,
    action: PayloadAction<{ fileId: string; stale: boolean }>
  ) => {
    const { fileId, stale } = action.payload;
    for (const editor of state.editors) {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        if (stale) file.formStale = true;
        else delete file.formStale;
        break;
      }
    }
  },
  markFileSaved: (
    state: EditorApiState,
    action: PayloadAction<{ fileId: string; mtimeMs?: number }>
  ) => {
    const { fileId, mtimeMs } = action.payload;
    for (const editor of state.editors) {
      const file = editor.editedFiles.find((f) => f.id === fileId);
      if (file) {
        file.isDirty = false;
        file.isNew = false;
        file.contentDirty = false;
        // Refresh the external-change baseline to the just-written mtime.
        if (mtimeMs !== undefined) file.mtimeMs = mtimeMs;
        break;
      }
    }
  },
  updateEditedFileId: (
    state: EditorApiState,
    action: PayloadAction<{ oldId: string; newId: string; newName?: string }>
  ) => {
    const { oldId, newId, newName } = action.payload;
    const prefix = oldId + "/";
    for (const editor of state.editors) {
      editor.editedFiles = editor.editedFiles.map((file) => {
        // A `file` compare target follows the renamed/moved file or folder.
        const t = file.compareTarget;
        if (t?.kind === "file") {
          const next = rewriteIdOnRename(t.fileId, oldId, newId);
          if (next !== t.fileId)
            file = { ...file, compareTarget: { kind: "file", fileId: next } };
        }
        // On a rename `newName` is supplied so the open file's tab label tracks
        // the new name; a plain move omits it and keeps the existing name.
        if (file.id === oldId)
          return { ...file, id: newId, ...(newName ? { name: newName } : {}) };
        if (file.id.startsWith(prefix))
          return { ...file, id: newId + file.id.slice(oldId.length) };
        return file;
      });
      if (editor.openFileId === oldId) {
        editor.openFileId = newId;
      } else if (editor.openFileId?.startsWith(prefix)) {
        editor.openFileId = newId + editor.openFileId.slice(oldId.length);
      }
      editor.openFileHistory = editor.openFileHistory.map((id) => {
        if (id === oldId) return newId;
        if (id.startsWith(prefix)) return newId + id.slice(oldId.length);
        return id;
      });
    }
  },
};

export default reducers;
