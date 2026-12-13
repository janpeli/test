# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev        # Start dev server (Vite + Electron hot reload)
npm run build      # tsc + Vite build + electron-builder (produces distributable)
npm run lint       # ESLint (zero warnings policy)
npm run preview    # Vite preview of the renderer only
npm test           # Vitest (run once); npm run test:watch for watch mode
```

`npm test` runs Vitest (config: `vitest.config.ts`, separate from `vite.config.ts` so the Electron plugins never load under test). For non-trivial pure logic, extract a dependency-free `*.core.ts` module (no `@/…` app/store/Electron imports) so it can be verified in isolation without launching the GUI, and add a `*.core.test.ts` next to it. `src/lib/products/resolve-references.core.ts` (pure walk) vs `resolve-references.ts` (store-bound wrapper) is the reference split.

Verifying GUI behaviour means running the Electron app (`npm run dev`); there is no headless harness, so confirm UI/interaction changes with the user rather than asserting them done from code alone.

The `@` path alias resolves to `./src`.

## Architecture Overview

This is an **Electron + React + TypeScript** desktop application — a modeling tool for creating and editing YAML-based data models. Vite handles bundling for both processes.

- **Main process** (`electron/`): Node.js — filesystem, git, rendering (Nunjucks, resvg), all IPC handlers in `electron/src/project/`.
- **Renderer process** (`src/`): React SPA, Redux Toolkit state in `src/API/`, called through `window.project.*` (context bridge).

Detailed docs live in [`documentation/`](documentation/). They are **not** loaded automatically — open the ones relevant to your task using the table below.

## Read before working on…

| Area | Touches (paths / concepts) | Read |
|------|----------------------------|------|
| Processes, IPC, push events, file open/save flow | `electron/main.ts`, `preload.ts`, `ipc-contract.ts`, `context-bridges/`, `setupIPCMain`, `openFileById`, `saveEditedFile` | [architecture.md](documentation/architecture.md) |
| Redux slices & imperative API modules | `src/API/**` (`*-api.ts`, `*.slice.ts`) | [state-management.md](documentation/state-management.md) |
| SOURCE↔FORM live sync, form undo/redo, form remounts | `editor-api.ts`, `editorForms`, `formSync`, `editorHistory`, `contentDirty`, Monaco change handling | [editor-sync-undo.md](documentation/editor-sync-undo.md) |
| Editor panes/modes, split & narrow layout, mode assignment | `content-editor*.tsx`, `pane-layout.core.ts`, `editor-layout.ts`, `createEditedFile`, `EditorModeType`, canvas/markdown panes | [editor-modes.md](documentation/editor-modes.md) |
| Per-file git history view (diff, Fields, Preview, Restore) | `src/features/Editor/git-history/**`, `field-diff/`, `openFileHistory` | [history-view.md](documentation/history-view.md) |
| File compare (COMPARE pane: vs other file / saved / clipboard), shared Monaco diff hook | `src/features/Editor/compare/**`, `compare-api.ts`, `compare.slice.ts`, `diff/use-monaco-diff.ts` | [compare-view.md](documentation/compare-view.md) |
| Drawio editor | `drawio-editor/**`, `drawio-protocol.core.ts`, `data/drawio-webapp/`, `use-overlay-cover.ts`, any new overlay/popup UI | [drawio.md](documentation/drawio.md) |
| Plugins, JSON Schema forms, products (Nunjucks), `$reference` resolution, canvas drag-insert, `default_canvas_type` | `data/plugins/**`, `plugins.ts`, `products.ts`, `src/lib/products/**`, `JSONSchemaToZod/` | [plugins-and-products.md](documentation/plugins-and-products.md) |
| Integrated terminal (node-pty + xterm.js), Terminal tab in the status panel, keys that bypass the shell | `electron/src/project/terminal*.ts`, `src/API/terminal-api/**`, `src/lib/terminal/**`, `StatusPanel/components/terminal-panel.tsx` | [terminal.md](documentation/terminal.md) |
| Canvas (Mermaid) image export | `modal-export-canvas.tsx`, `src/lib/canvas/**`, `exportImage`, resvg | [canvas-export.md](documentation/canvas-export.md) |
| Theme / live theme in imperative libs | `theme.slice.ts`, Mermaid/Monaco theming | [theme.md](documentation/theme.md) |
| Treeview (explorer, plugins tree, reference picker), context menus, tree git decorations, `src/components/ui` | `src/components/ui/treeview/**`, `main-sidebar-api.ts`, `main-sidebar-explorer.tsx` | [treeview.md](documentation/treeview.md) |
| Git read side, `GitInfo`, `gitAPI` slice, `.git` watcher, Repo panel lists/commits | `electron/src/project/git.ts`, `git.core.ts`, `git-watcher*.ts`, `src/API/git-api/git-api.ts`, `main-sidebar-repo.tsx`, `repo-commits*` | [git/overview.md](documentation/git/overview.md) |
| Blame (SOURCE gutter + FORM field indicators) | `getFileBlame`, `src/API/blame-api/`, `use-monaco-blame.ts`, `field-blame.tsx`, `src/lib/blame/` | [git/blame.md](documentation/git/blame.md) |
| Git write operations (main process), safety rules, env/timeouts | `electron/src/project/git-write*.ts`, `GitWriteResult` | [git/write-ops.md](documentation/git/write-ops.md) |
| Staging, discard, commit box | `repo/changes-*.tsx`, `repo/commit-box.tsx`, `git-write-api.ts` | [git/staging-commit.md](documentation/git/staging-commit.md) |
| Fetch/pull/push, branches, merge banner, reloading open editors from disk, conflict markers | `repo/branch-*.tsx`, `repo/sync-*`, `git-sync-api.ts`, `reload-open-files*.ts`, `conflict-markers.core.ts` | [git/sync-branches.md](documentation/git/sync-branches.md) |

Git work usually spans several rows: always read [git/overview.md](documentation/git/overview.md) first.

## Critical invariants (easy to break silently)

- **Monaco:** never use `setValue()` for external content — apply via bracketed `pushEditOperations` with `isApplyingExternalRef` set; FORM→SOURCE writes use `setFileContent` *without* `fromSource`. → [editor-sync-undo.md](documentation/editor-sync-undo.md)
- **Forms:** never bump `formSync` on in-form edits (remounts mid-typing); only on external writes. → [editor-sync-undo.md](documentation/editor-sync-undo.md)
- **Panes:** anything that depends on a pane being on screen uses `useDisplayedViews` / `EditorLayoutContext`, not raw `activeViews`. → [editor-modes.md](documentation/editor-modes.md)
- **Canvas files** (`*.can.md`) hold bare Mermaid source, never a fenced ```` ```mermaid ```` block. → [editor-modes.md](documentation/editor-modes.md)
- **Nunjucks** renders only in the main process (renderer CSP forbids `eval`). → [plugins-and-products.md](documentation/plugins-and-products.md)
- **Drawio** iframes paint above all overlays regardless of z-index; new always-on-top UI must be detectable by `use-overlay-cover.ts`. → [drawio.md](documentation/drawio.md)
- **Treeview:** no `useState`/`useReducer` for tree state — use `TreeController`/`NodeController` + `render()`; push external updates via `update_MAIN_SIDEBAR_EXPLORER_TREE()`; row height 24px must match `h-6`. → [treeview.md](documentation/treeview.md)
- **Git:** `git.ts` is read-only (writes live in `git-write.ts`); only the Repo panel fetches git info; call `refreshGitInfo()` after every write op; never `--force`/`reset --hard`/`clean`. → [git/overview.md](documentation/git/overview.md), [git/write-ops.md](documentation/git/write-ops.md)

## Maintaining these docs

When you change behaviour described in a doc, update that doc (not this file). Add a new area as a new file in `documentation/` plus a row in the table above; keep this file to commands, the index and cross-cutting invariants.
