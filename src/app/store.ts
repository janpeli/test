import { configureStore } from "@reduxjs/toolkit";
import { mainSidebarSlice } from "@/API/GUI-api/main-sidebar.slice";
import { projectAPISlice } from "@/API/project-api/project-api.slice";
import { gitAPISlice } from "@/API/git-api/git-api.slice";
import { blameAPISlice } from "@/API/blame-api/blame-api.slice";
import { searchAPISlice } from "@/API/search-api/search.slice";
import { editorAPISlice } from "@/API/editor-api/editor-api.slice";
import { editorFormsSlice } from "@/API/editor-api/editor-forms.slice";
import { formSyncSlice } from "@/API/editor-api/editor-form-sync.slice";
import { editorHistorySlice } from "@/API/editor-api/editor-history.slice";
import { themeSlice } from "@/API/GUI-api/theme.slice";
import { fontSlice } from "@/API/GUI-api/font.slice";
import { editorFontSizeSlice } from "@/API/GUI-api/editor-font-size.slice";
import { modalSlice } from "@/API/GUI-api/modal.slice";
import { activeContextSlice } from "@/API/GUI-api/active-context.slice";
import { statusPanelSlice } from "@/API/GUI-api/status-panel.slice";
import { commandPaletteSlice } from "@/API/GUI-api/command-palette.slice";
import { clipboardSlice } from "@/API/GUI-api/clipboard.slice";
import { compareSlice } from "@/API/editor-api/compare.slice";
import { terminalSlice } from "@/API/terminal-api/terminal.slice";

// ...

export const store = configureStore({
  reducer: {
    mainSidebar: mainSidebarSlice.reducer,
    projectAPI: projectAPISlice.reducer,
    gitAPI: gitAPISlice.reducer,
    blameAPI: blameAPISlice.reducer,
    searchAPI: searchAPISlice.reducer,
    editorAPI: editorAPISlice.reducer,
    themeAPI: themeSlice.reducer,
    fontAPI: fontSlice.reducer,
    editorFontSizeAPI: editorFontSizeSlice.reducer,
    editorForms: editorFormsSlice.reducer,
    formSync: formSyncSlice.reducer,
    editorHistory: editorHistorySlice.reducer,
    modalAPI: modalSlice.reducer,
    activeContext: activeContextSlice.reducer,
    statusPanel: statusPanelSlice.reducer,
    commandPalette: commandPaletteSlice.reducer,
    clipboard: clipboardSlice.reducer,
    compare: compareSlice.reducer,
    terminal: terminalSlice.reducer,
  },
});

// Infer the `RootState` and `AppDispatch` types from the store itself
export type RootState = ReturnType<typeof store.getState>;
// Inferred type: {posts: PostsState, comments: CommentsState, users: UsersState}
export type AppDispatch = typeof store.dispatch;
