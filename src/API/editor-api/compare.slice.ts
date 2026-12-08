import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import type { RootState } from "../../app/store";
import { filesDeleted, updateEditedFileId } from "./editor-api.slice";
import { rewriteIdOnRename } from "./compare-paths.core";

// The file picked with "Select for Compare" (Explorer / tab / menubar), the
// left side of a later "Compare with 'X'". Global, like the tree clipboard.
interface CompareState {
  selectedId: string | undefined;
}

const initialState: CompareState = { selectedId: undefined };

export const compareSlice = createSlice({
  name: "compare",
  initialState,
  reducers: {
    setCompareSelection: (state, action: PayloadAction<string | undefined>) => {
      state.selectedId = action.payload;
    },
  },
  // The selection is a path: follow rename/move, drop it on delete.
  extraReducers: (builder) => {
    builder.addCase(updateEditedFileId, (state, action) => {
      if (!state.selectedId) return;
      const { oldId, newId } = action.payload;
      state.selectedId = rewriteIdOnRename(state.selectedId, oldId, newId);
    });
    // Only a real delete drops it; closing the tab keeps it (still on disk).
    builder.addCase(filesDeleted, (state, action) => {
      if (state.selectedId && action.payload.includes(state.selectedId))
        state.selectedId = undefined;
    });
  },
});

export const { setCompareSelection } = compareSlice.actions;

export const selectCompareSelection = (state: RootState) =>
  state.compare.selectedId;
