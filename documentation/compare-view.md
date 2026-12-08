# COMPARE view (file compare)

> Part of the project docs — index in [CLAUDE.md](../CLAUDE.md).

**COMPARE** (`src/features/Editor/compare/compare-editor.tsx`) is a per-file pane like HISTORY: never part of `modes`, shown via `setFileCompareTarget` (which also `focusView`s it — added to the end of `activeViews`, never replacing a view, so closing COMPARE restores what was displayed, also in a narrow editor; see [editor-modes.md](editor-modes.md)) and hidden via `closeCompare` (`setFileActiveViews` minus COMPARE, falling back to SOURCE). It is mounted lazily: `content-editor.tsx` renders it only once the file has COMPARE in `activeViews` or a `compareTarget`, then keeps it mounted (unmounted again when the pane slot switches to another file), so panes that never compare don't pay for a hidden diff editor. It is a **read-only** Monaco diff:

- **Right (modified)** — the open file's **live** `EditedFile.content` (unsaved edits included), patched in place per keystroke with `applyInPlace` (no model recreation).
- **Left (original)** — `EditedFile.compareTarget` (`CompareTarget` in pure `compare.core.ts`):
  - `{ kind: "file", fileId }` — another project file: its live content when it is open in any editor (`selectAnyEditedFileById`), else read from disk (`getFileContent`) while the pane is shown; **Reload** re-reads. The disk copy is dropped whenever the left side is live (or nothing needs reading), so closing the target always starts a fresh read and never shows an older read.
  - `{ kind: "saved" }` — this file on disk (= unsaved changes); re-read after each save (`mtimeMs`) and on Reload. A never-saved (`isNew`) file compares against empty.
  - `{ kind: "text", text, label }` — a snapshot captured by "Compare with Clipboard" (`navigator.clipboard.readText()`; failures go to the status panel).

Models are recreated only when the comparison identity (`targetKey`) changes; otherwise both sides are patched in place. Toolbar (reuses `HistoryToolbar`): difference count (`onDidUpdateDiff` → `getLineChanges()`), previous/next (`goToDiff`, also F7/Shift+F7), **Ignore whitespace** (`ignoreTrimWhitespace`, persisted in `localStorage`, default **off** unlike Monaco), collapse unchanged regions (`hideUnchangedRegions`), side-by-side/inline (own `localStorage` key `compare-diff-side-by-side`, separate from HISTORY's; `readSideBySide`/`writeSideBySide` take an optional key), Reload, Close.

**Entry points** — all in `src/API/editor-api/compare-api.ts` (`openCompare`, `compareFiles`, `compareWithSaved`, `compareWithClipboard`, `selectForCompare`, `compareWithSelected`, `closeCompare`):
- Explorer file context menu: `createCompareCommands` (category `"Compare"` in `COMMAND_CATEGORIES`; omitted for externally-opened types per `isExternalOpenFile`) — Select for Compare / Compare with 'X' / Compare with Saved (dirty, saved files only) / Compare with Clipboard.
- Tab context menu (`tab-context-menu.tsx`): the same four items.
- Menubar **Compare** dropdown (`content-editor-menubar.tsx`): the same, plus every other open file as a quick target, plus Close Compare.

"Select for Compare" is global (`compare.slice.ts`, `state.compare.selectedId`); "Compare with 'X'" opens/activates the file it was invoked on with X on the left. `openOrActivate` catches open failures and reports them via `addErrorMessage` (no unhandled rejection).

**Rename/delete:** `selectedId` and any `{ kind: "file" }` `compareTarget` follow renames/moves, folder prefixes included (pure `rewriteIdOnRename` in `src/API/editor-api/compare-paths.core.ts`; `compare.slice` `extraReducers` on `updateEditedFileId`, plus the `updateEditedFileId` reducer for targets). Only a real delete clears them: `filesDeleted(ids)` (dispatched by `deleteProjectNode`/`deleteProjectFolder`, and by `closeFile` for a never-saved file) clears the selection and unsets matching `compareTarget`s. A plain tab close (`removeEditedFile`) keeps both — a closed target is read from disk. The left side of a `saved` comparison is the live content whenever the file is clean (no flash of stale differences after a save), and the diff is hidden (`invisible`) while a new left side is loading or when it failed to load.

The menubar's Compare list uses the memoized `selectAllOpenFileIds` with `shallowEqual`, so menubars don't re-render on keystrokes.

The Monaco diff editor setup (theme, font size, model swap) is shared with HISTORY via `src/features/Editor/diff/use-monaco-diff.ts` (`useMonacoDiff`, `applyInPlace`).
