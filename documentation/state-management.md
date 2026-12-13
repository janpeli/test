# State Management

> Part of the project docs — index in [CLAUDE.md](../CLAUDE.md).

## State Management (`src/API/`)

Redux Toolkit slices, grouped by domain:

| Slice | Purpose |
|-------|---------|
| `editorAPI` | Open files, tabs, active editor, editor modes (SOURCE/FORM/MARKDOWN/CANVAS) |
| `editorForms` | Form data keyed by file ID — source of truth when saving in FORM mode |
| `formSync` | Per-file counter bumped on **external** writes to `editorForms` (sync, undo/redo); folded into each form's React `key` to remount it |
| `editorHistory` | Per-file FORM undo/redo stacks (`past`/`future` whole-form snapshots) |
| `projectAPI` | Current project path, `ProjectStructure` tree, loaded plugins |
| `mainSidebar` | Sidebar collapsed/expanded state |
| `modalAPI` | Which modal is open and its context ID |
| `activeContext` | Currently selected node in the project tree |
| `statusPanel` | Status panel visibility and content (Output / Error / Terminal tab) |
| `terminal` | Terminal tabs (renderer keys, titles, active); xterm instances live in `terminal-api.ts` — see [terminal.md](terminal.md) |
| `themeAPI` | UI theme |
| `gitAPI` | Read-only git state of the open project (branch, ahead/behind, working-tree status, commits, remotes) for the Repo panel |

Each domain also has an imperative API module (e.g. `editor-api.ts`, `project-api.ts`) that dispatches to the store directly — these are called from UI event handlers rather than dispatching actions manually.
