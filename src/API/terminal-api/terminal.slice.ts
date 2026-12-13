import type { RootState } from "@/app/store";
import { createSlice, PayloadAction } from "@reduxjs/toolkit";

// Serializable terminal tab state only. The xterm instances and pty ids live
// in terminal-api.ts (imperative, outside the store).

export interface TerminalTab {
  /** Renderer-side key (stable for the tab's life; not the pty id). */
  key: number;
  title: string;
}

interface TerminalState {
  tabs: TerminalTab[];
  activeKey: number | null;
}

const initialState: TerminalState = { tabs: [], activeKey: null };

export const terminalSlice = createSlice({
  name: "terminal",
  initialState,
  reducers: {
    terminalAdded: (state, action: PayloadAction<TerminalTab>) => {
      state.tabs.push(action.payload);
      state.activeKey = action.payload.key;
    },
    terminalRemoved: (state, action: PayloadAction<number>) => {
      const idx = state.tabs.findIndex((t) => t.key === action.payload);
      if (idx === -1) return;
      state.tabs.splice(idx, 1);
      if (state.activeKey === action.payload) {
        // Activate the neighbour (the one that slid into its place, else the
        // previous one), like editor tabs.
        state.activeKey = (state.tabs[idx] ?? state.tabs[idx - 1])?.key ?? null;
      }
    },
    setActiveTerminal: (state, action: PayloadAction<number>) => {
      if (state.tabs.some((t) => t.key === action.payload)) {
        state.activeKey = action.payload;
      }
    },
  },
});

export const { terminalAdded, terminalRemoved, setActiveTerminal } =
  terminalSlice.actions;

export const selectTerminalTabs = (state: RootState) => state.terminal.tabs;
export const selectActiveTerminalKey = (state: RootState) =>
  state.terminal.activeKey;

export default terminalSlice.reducer;
