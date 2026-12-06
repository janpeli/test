import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import type { GitBlameLine } from "electron/src/project";
import {
  removeEditedFile,
  updateEditedFileId,
} from "../editor-api/editor-api.slice";

export interface BlameFileState {
  // The per-file Blame toggle (off by default; not persisted).
  enabled: boolean;
  // Blame of the file on disk as last fetched, or null before the first fetch.
  lines: GitBlameLine[] | null;
  loading: boolean;
  error: string | null;
}

export interface BlameAPIState {
  // Keyed by file id (project-relative path). Absent = blame off.
  files: Record<string, BlameFileState>;
}

const initialState: BlameAPIState = { files: {} };

export const blameAPISlice = createSlice({
  name: "blameAPI",
  initialState,
  reducers: {
    setBlameEnabled: (
      state,
      action: PayloadAction<{ fileId: string; enabled: boolean }>
    ) => {
      const { fileId, enabled } = action.payload;
      if (enabled) {
        state.files[fileId] = {
          enabled: true,
          lines: null,
          loading: false,
          error: null,
        };
      } else {
        // Dropping the entry frees the blame data along with the toggle.
        delete state.files[fileId];
      }
    },
    setBlameLoading: (state, action: PayloadAction<string>) => {
      const f = state.files[action.payload];
      if (f) f.loading = true;
    },
    setBlameLines: (
      state,
      action: PayloadAction<{ fileId: string; lines: GitBlameLine[] }>
    ) => {
      const f = state.files[action.payload.fileId];
      if (!f) return;
      f.lines = action.payload.lines;
      f.loading = false;
      f.error = null;
    },
    setBlameError: (
      state,
      action: PayloadAction<{ fileId: string; error: string }>
    ) => {
      const f = state.files[action.payload.fileId];
      if (!f) return;
      f.lines = null;
      f.loading = false;
      f.error = action.payload.error;
    },
  },
  extraReducers: (builder) => {
    // Keep the toggle with the file across rename/move (ids are paths). The
    // data is refetched by the consumer since the id changed.
    builder.addCase(updateEditedFileId, (state, action) => {
      const { oldId, newId } = action.payload;
      const prefix = oldId + "/";
      for (const id of Object.keys(state.files)) {
        let next: string | null = null;
        if (id === oldId) next = newId;
        else if (id.startsWith(prefix)) next = newId + id.slice(oldId.length);
        if (next === null) continue;
        state.files[next] = { ...state.files[id], lines: null };
        delete state.files[id];
      }
    });
    builder.addCase(removeEditedFile, (state, action) => {
      delete state.files[action.payload];
    });
  },
});

export const {
  setBlameEnabled,
  setBlameLoading,
  setBlameLines,
  setBlameError,
} = blameAPISlice.actions;

export default blameAPISlice.reducer;
