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

### Two Processes

**Main process** (`electron/`): Node.js, handles filesystem and IPC.
- `electron/main.ts` — creates the BrowserWindow, installs devtools extensions, calls `setupIPCMain()`
- `electron/preload.ts` — sets up context bridges, exposes `window.project.*` to the renderer
- `electron/src/project/` — all IPC handlers (open folder dialog, read/write files, manage project structure)
- `electron/src/project/plugin-definitions.ts` — scans `data/plugins/` directory, copies/removes plugins per project

**Renderer process** (`src/`): React SPA.

### Plugin System

See `data/plugins/PLUGIN_GUIDE.md` for the full plugin authoring reference.

Plugins live in `data/plugins/<plugin-dir>/` and each has:
- `config.yaml` — declares `name`, `uuid`, `target_db`, `parser`, and `base_objects` (each with a `name`, `sufix`, `archetype`, and `definition` pointing to a JSON Schema file)
- The JSON Schema defines the form structure rendered in the editor

When a project is opened, its `plugins/` subdirectory is scanned. Plugin schemas are loaded and drive dynamic form generation via `src/lib/JSONSchemaToZod/` (JSON Schema → Zod → react-hook-form).

### State Management (`src/API/`)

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
| `statusPanel` | Status panel visibility and content |
| `themeAPI` | UI theme |
| `gitAPI` | Read-only git state of the open project (branch, ahead/behind, working-tree status, commits, remotes) for the Repo panel |

Each domain also has an imperative API module (e.g. `editor-api.ts`, `project-api.ts`) that dispatches to the store directly — these are called from UI event handlers rather than dispatching actions manually.

### Live SOURCE↔FORM Sync & Undo/Redo (`editor-api.ts`)

Monaco `content` and parsed `editorForms[id]` are kept in step while editing — both panes stay live before save. All logic lives in `editor-api.ts`.

- **SOURCE→FORM** (`scheduleFormSyncFromContent`): Monaco's change handler debounces (250ms) then `applyContentToForm` re-parses YAML into `editorForms`. Invalid YAML mid-typing is ignored (returns false) until it parses again.
- **FORM→SOURCE** (`syncSourceFromForm`): form commits (`updateEditorFormData*`) re-serialize the form into `content`. Re-serializing **drops YAML comments/formatting** (same loss as on save).
- **Loop-safety:** SOURCE→FORM uses raw `updateFormData`; FORM→SOURCE dispatches `setFileContent` **without `fromSource`**, applied by Monaco via bracketed `pushEditOperations` (not `setValue()`, which would wipe its native undo stack) with `isApplyingExternalRef` set so the change event is suppressed.
- **`contentDirty`** (on `EditedFile`): set only by genuine Monaco edits (`setFileContent` `fromSource: true`), cleared by `markFormEdited`/`markFileSaved`. `saveEditedFile` reads it to persist whichever pane holds the latest edit, reconciling SOURCE content back into the form.
- **Undo/redo** (`undoForm`/`redoForm`, `editorHistory` slice): **FORM only** — Monaco owns SOURCE text undo natively. Bound to `mod+z`/`mod+shift+z` with `skipMonaco: true` in `registry.ts` so the shortcut doesn't fire while Monaco is focused. Snapshots are recorded on form commit; each field blur is one undo boundary.
- **Why forms remount:** react-hook-form reads `defaultValues` only at mount and some fields (TagField/ComboboxField) snapshot their value at mount, so `form.reset()` can't refresh them. External writes bump `formSync[id]`, folded into the form's React `key` (`EditorFormPanels`) to remount it. Never bump `formSync` on in-form edits (would remount mid-typing). Half-typed YAML can briefly reach fields, so guard against null/non-string values (see `tag-input.tsx`, `editor-form-error-boundary.tsx` `resetKey`).

### Theme System

Theme values: `"dark" | "light" | "system"`. Stored in `localStorage` (`vite-ui-theme`) and in the `themeAPI` Redux slice (`src/API/GUI-api/theme.slice.ts`).

**Pattern for third-party libraries that need live theme updates:** watch the `<html>` class via `MutationObserver` rather than the Redux selector — imperative libraries like Mermaid and Monaco can't subscribe to the store, so DOM observation is more direct.

```tsx
const [isDark, setIsDark] = useState(
  document.documentElement.classList.contains("dark")
);
useEffect(() => {
  const observer = new MutationObserver(() =>
    setIsDark(document.documentElement.classList.contains("dark"))
  );
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  return () => observer.disconnect();
}, []);
```

This pattern is already used in `canvas-editor.tsx` (Mermaid themes `"dark"`/`"default"`) and `monaco-editor.tsx` (`monaco.editor.setTheme("vs-dark"/"vs")`).

### Editor Modes

`ContentEditor` renders all panes simultaneously, toggling visibility via `aria-hidden` and inline `width: 0`. When two or more views are active the panes split horizontally with a draggable resize bar.

**Narrow editor = one pane.** When the editor area is narrower than `NARROW_EDITOR_PX` (900px, `src/lib/pane-layout.core.ts`, measured by a ResizeObserver on the `ContentEditor` root), only the **most recently opened** view is displayed — `activeViews` is ordered by opening, its last entry wins. `activeViews` itself is not changed, so widening restores the split. In narrow mode the menubar toggles call `switchFileView` instead of `toggleFileView`: an open view is moved to the end, a closed one **replaces** the displayed (last) one, so switching while narrow doesn't grow the split that returns on widening. `openFileHistory` moves/adds HISTORY to the end (`focusView`). Anything that depends on a pane actually being on screen must use `useDisplayedViews(editorIdx)` / `EditorLayoutContext` (`src/features/Editor/editor-layout.ts`), not raw `activeViews`.

- **SOURCE** — Monaco editor, raw file content
- **FORM** — Dynamic form generated from plugin JSON Schema. `RenderFormField` recurses through schema properties, routing to typed field components.
- **MARKDOWN** — `markdown-it` HTML preview; read-only
- **CANVAS** — Mermaid diagram preview (`mermaid` v11); live-renders the file content as a diagram. A `*.can.md` file holds **raw Mermaid source, not fenced markdown** — `canvas-editor.tsx` passes `content.trim()` straight to `mermaid.render()`. Anything that writes canvas content (e.g. a basic product's `*.can.njk` template, or drag-to-insert) must emit bare Mermaid compatible with the rest of the file (e.g. an `erDiagram` entity block), not a ```` ```mermaid ```` block.
- **PRODUCT** — Read-only Monaco view of a *product*: a Nunjucks template (declared on the object type in `config.yaml`) rendered against the object's data. See "Products" below.
- **DRAWIO** — Full drawio diagram editor for `*.drawio` XML files, embedded in an iframe. See "Drawio Editor" below.
- **HISTORY** — Git history of the open file (`git-history/git-history-editor.tsx`), toggled from the menubar for any file (not part of `modes`). Commit list (`--follow`, renames) + read-only `monaco.editor.createDiffEditor`: a commit diffs `<hash>^` at `oldPath ?? path` vs `<hash>` at `path` (`getFileAtRevision`; `null` → empty side). A pinned **"Uncommitted changes"** (`WORKTREE`) entry diffs HEAD vs the **live** `EditedFile.content` (unsaved edits included), updated **in place** per keystroke via a minimal `applyEdits` (no model/editor recreation, no HEAD refetch). Selection is `EditedFile.historySelection` (`"WORKTREE" | hash`); default (worktree if changed, else newest commit) is pinned into the store once loaded. Open it programmatically with `openFileHistory(fileId, selection)` (`editor-api.ts`). Fetches only while shown; re-fetches when `selectGitInfo` changes, dropping a vanished hash / a just-committed WORKTREE selection (`keepSelectionAfterReload`). Side-by-side↔inline toggle persisted in `localStorage`. Pure logic in `git-history.core.ts`; language via shared `monaco-language.core.ts`; dates via `src/lib/relative-date.core.ts`.
  - **Text / Fields / Preview view switch** (`history-toolbar.tsx`: `HistoryViewSwitch` + `HistoryToolbar` with `controls`/`actions` slots): preferred mode in `localStorage`, modes listed in `HISTORY_VIEW_MODES` (`git-history.core.ts`; add a mode there + a `viewOptions` entry), shown mode resolved by `resolveHistoryView` (falls back to Text). **Fields** = field-level diff of the parsed YAML via pure `src/lib/field-diff/field-diff.core.ts` `diffFields(old, new, schema)` (schema titles as labels; arrays of objects matched by `Unique_properties` → `name`/`id`/`general.name` → `required` → `*_name`, else index; one `reordered` change per array; empty values `""`/`[]`/`{}`/absent are equal; refs shown as ids), rendered grouped by top-level section in `field-diff-view.tsx`. Offered only for object files (`plugin_uuid` + `FORM` mode + parseable plugin schema from `selectSchemaByFileId`) — disabled otherwise; when a side doesn't parse to a YAML mapping it falls back to Text with a note (`use-field-diff.ts`). Works for commits (fetched texts kept in `commitTexts`) and WORKTREE (deferred live content). The Monaco diff stays mounted (hidden) in other modes.
  - **Preview** — the selected revision (commit's version, or the deferred live content for WORKTREE) rendered read-only in `history-preview.tsx`; kind from pure `previewKindFor(modes, productCount)`: DRAWIO → `drawio-editor/drawio-viewer.tsx` (own iframe in drawio's chromeless **lightbox** mode, `buildDrawioUrl({ readOnly: true })`, `load` without autosave, only `init` handled — never writes the store; runs its **own `useOverlayCover`** so menus punch holes / dialogs hide it), CANVAS → shared `renderDiagramSvg`, MARKDOWN → `MarkdownPreview({ content })` (exported from `markdown-editor.tsx`), PRODUCT (object types with products) → shared `src/lib/products/render-product.ts` `renderProductText(template, data)` (also used by `product-editor.tsx`); `$reference`s resolve against the **current** referenced objects, not their historical versions. Disabled for other files; a file absent at the commit falls back to Text with a note.
  - **Restore this version** (toolbar `actions`, aria-label "Restore this version"): commits only (disabled for WORKTREE, while loading, when the file didn't exist at the commit, or when it equals the editor content — `restoreState`). `restore-revision.ts` `restoreRevisionContent()` applies the commit's text like a SOURCE edit: `setFileContent({ fromSource: true })` (dirty + `contentDirty`, so save persists the exact text) → Monaco applies it via bracketed `pushEditOperations` (one native undo step) → `scheduleFormSyncFromContent` re-parses into the form + bumps `formSync` (FORM remounts); the pre-restore form is recorded as a FORM undo step. Never writes disk/repo. If the file is dirty, `restore-confirm-dialog.tsx` (local Radix dialog) asks first.

`EditorModeType`: `"SOURCE" | "FORM" | "MARKDOWN" | "PRODUCT" | "CANVAS" | "DRAWIO" | "HISTORY"`

`createEditedFile()` in `editor-api.ts` assigns modes by file type:
- `*.can.md` — detected by `name.endsWith(".can")` → `["SOURCE", "CANVAS"]`
- `*.drawio` → `["SOURCE", "DRAWIO"]` (opens on `DRAWIO` alone; SOURCE shows the raw XML with Monaco's `xml` language)
- `*.md` / `*.markdown` → `["SOURCE", "MARKDOWN"]`
- everything else → `["SOURCE", "FORM"]`, plus `"PRODUCT"` when the object type declares products

### Drawio Editor

`*.drawio` files are edited in the real drawio editor, vendored and fully offline:

- **Bundle:** a pinned, pruned copy of the pre-built drawio webapp lives at `data/drawio-webapp/` (provenance/prune list in `DRAWIO_VERSION.md` there; refresh procedure in `scripts/update-drawio.md`; Apache-2.0 — the entry is added to the notices generator's `EXTRA_COMPONENTS`, and no draw.io branding may be used in the UI). It ships outside the asar via the existing `data → data` extraResources mapping.
- **Serving:** the main process registers a privileged `drawio://` scheme (`electron/main.ts`, path resolution + MIME in `electron/src/project/drawio-protocol.core.ts` — pure, tested). The iframe URL `drawio://webapp/index.html?embed=1&proto=json&…` is identical in dev and packaged builds. The renderer CSP has `frame-src drawio:` for it.
- **Embed protocol** (`src/features/Editor/drawio-editor/drawio-embed.core.ts`, pure, tested): drawio posts JSON strings — `init` (answered with a `load` action carrying `EditedFile.content`, autosave on), `autosave`/`save` (full updated XML). drawio is a pure in-memory XML editor; all disk I/O stays on the normal `getFileContent`/`writeEditedFile` pipeline (form-less files persist raw `content`, so app Ctrl+S just works; drawio's internal Ctrl+S fires the `save` event which also calls `saveEditedFile`).
- **Sync loop-safety:** `autosave` → `setFileContent` **without** `fromSource` (Monaco applies it as an external edit); SOURCE edits → 250ms-debounced `load` push, skipped while the XML doesn't parse. Both directions are guarded by `createEchoGuard()` (comparison against the one XML the iframe currently holds — last load pushed in or last autosave accepted out) — same philosophy as the SOURCE↔FORM sync.
- **Iframe pool** (`drawio-editor.tsx` + `drawio-frame.tsx`): the embed protocol cannot export/restore viewport or undo state, so each open drawio file keeps its own always-mounted iframe; tab switches are CSS visibility swaps (viewport/selection/undo survive). LRU-capped at `MAX_LIVE_FRAMES` (4) — evicted/cold tabs reload content correctly but lose viewport/undo, as does an app restart. `visibility: hidden` (not `display: none`) keeps hidden frames laid out so re-showing needs no resize.
- **Theme:** drawio's `ui=` is a load-time URL param — a theme flip reloads the visible frame immediately (iframe `key` swap) and hidden frames lazily on next activation.
- **Overlay stacking:** the drawio iframes are cross-origin **out-of-process frames** — Electron composites them on their own surface, which paints **above the app's portaled overlays regardless of z-index** (menus/selects/dialogs would appear "under" the diagram; z-index can never fix this). `use-overlay-cover.ts` watches for open Radix menus/listboxes/dialogs (tooltips excluded) and visibility-hides the frames while one overlaps the pane. To stay cheap while a drawio tab is open, it observes only `<body>` childList (Radix portals mount there) plus targeted attribute observers on the currently open overlays — **not** a document-wide attribute observer (Monaco's constant style mutations would wake it every frame). Any new always-on-top UI that must render over a drawio pane needs to be detectable by that hook's selectors.
- **Creating files:** the tree context menu's "Drawio diagram" command (`commands.ts`) opens the `create-drawio` modal (`modal-create-new-drawio.tsx`, a thin wrapper over the shared `create-file-modal.tsx` — one name input + validation shared with the markdown/SQL/canvas modals); `createDrawioFileInParent()` (`project-api/project-tree.ts`) writes the file seeded with `DRAWIO_EMPTY_DIAGRAM` (exported from `drawio-embed.core.ts`) and opens it.

### Products

A **product** is a Nunjucks template bound to an object type; rendering it against an object's data produces a text artifact (e.g. Oracle table DDL). Authoring lives entirely in plugin files — see `data/plugins/PLUGIN_GUIDE.md` §1a. Object types declare `products[]` under their `base_object` in `config.yaml`; `loadPlugin()` (`electron/src/project/plugins.ts`) inlines each product's template source the same way it inlines `definition`/`template`.

Rendering runs in the **main process**, not the renderer: Nunjucks compiles templates with `eval`/`new Function`, which the renderer CSP (`script-src 'self'` in `index.html`) forbids. `electron/src/project/products.ts` holds the configured Nunjucks `Environment` (`autoescape: false`, `throwOnUndefined: false`, `trimBlocks`/`lstripBlocks` on) and `renderProduct()`, exposed over IPC as `window.project.renderProduct({ template, context })` (channel `render-product`).

Renderer flow:
- Selectors (`editor-api.selectors.ts`): `selectOpenFileProducts` (resolves products via the file's `plugin_uuid` + `sufix`), `selectOpenFileActiveProduct` (defaults to the first product), and `selectOpenFileData` (the template context: **live `editorForms[fileId]` first**, falling back to `yaml.parse(content)` — so the view updates as the form is edited, before save).
- `product-editor.tsx` — read-only Monaco pane + copy button, rendered as a normal split pane in `content-editor.tsx`. It calls `resolveProductContext()` then `window.project.renderProduct` (debounced, race-guarded) whenever the template or data changes.
- The menubar (`content-editor-menubar.tsx`) renders PRODUCT as its own **button group** (one toggle per product, next to the mode toggles) rather than a single mode toggle; clicking a product opens the pane / switches product / clicking the visible one hides it. The active product is stored per file as `EditedFile.activeProductName`.

**Reference resolution (`src/lib/products/resolve-references.ts` + pure `resolve-references.core.ts`):** `selectOpenFileData` returns the object's *own* data; `resolveProductContext()` then walks it (in the renderer) and resolves cross-file refs **one level deep** before rendering. The pure walk (`resolveReferences(data, load, opts)`) lives in `resolve-references.core.ts` with no app imports so it is unit-testable; the `.ts` wrapper supplies the store-bound `loadObjectData` loader and the dev warning — a `{ $reference: id }` node becomes the referenced object's data (so templates read `c.referenced_table.general.name`), a `{ $sub_reference: [..] }` node becomes its array. Reuses `getFileContentById` (prefers live `editorForms[id]`), guards cycles/missing files, and `console.warn`s on an unresolved ref in dev. Main's `renderProduct` stays a dumb template renderer.

**Canvas drag-to-insert (`src/lib/products/canvas-insert.ts`):** the treeview drag (`node-controller.ts` `handleDragStart`) sets a separate `application/x-model-object` payload (single node id) alongside the internal-reorder `custom/treeDraggNodes` key, so move behaviour is untouched. `canvas-editor.tsx` adds `onDragOver`/`onDrop`; on drop, `insertObjectIntoCanvas()` finds the object's **basic** product (`products[].basic === true`), resolves its context, renders it, and **appends** the Mermaid text via `setFileContent` (seeding the owning plugin's `default_canvas_type`, falling back to `erDiagram`, as the header on an empty canvas). Object types with no basic product are a graceful no-op.

**Default canvas type:** a plugin may declare a top-level `default_canvas_type` in `config.yaml` (a Mermaid diagram keyword, e.g. `erDiagram`). When a canvas (`*.can.md`) is created in a model belonging to that plugin, `createCanvasFileInParent()` (`project-api.ts`) seeds the file's first line with that keyword instead of the generic `CANVAS_INITIAL_CONTENT` flowchart placeholder. The field is optional on the `Plugin` interface (`electron/src/project/index.ts`) and is picked up automatically by `loadPlugin()`'s `yaml.parse` (no inlining needed since it is a scalar).

### Diagram Export (canvas)

The canvas menubar's export button (shown only when the CANVAS view is active) opens `modal-export-canvas.tsx` (PNG/SVG, transparent/white background, 1–4× scale, live preview).

- **One Mermaid config** for canvas, preview, and export: `src/lib/canvas/mermaid-init.ts` `initMermaid(isDark)` sets `htmlLabels:false` so labels render as native SVG `<text>`, not `<foreignObject>` — required because the rasteriser ignores `<foreignObject>`. This makes the export pixel-identical to the on-screen canvas.
- **Pure SVG helpers** live in `src/lib/canvas/export-image.core.ts` (no app/mermaid imports, esbuild-testable): `getDiagramSize`, `pinSvgSize`, `injectBackground`, `prepareSvgString`, `stripCanvasExtension`. `export-image.ts` adds the mermaid-bound `renderDiagramSvg` and re-exports the core.
- **Rasterisation runs in the main process** with `@resvg/resvg-js` (`exportImageFile` / `rasterizeSvgToPng` in `electron/src/project/project.ts`, IPC `export-image` → `window.project.exportImage`). resvg is headless (no BrowserWindow/canvas), so there's no screen-size clamp, paint-timing race, or transparency loss. PNG: `fitTo:{mode:"zoom",value:scale}` + `background`; SVG: written verbatim (renderer bakes size/background via `prepareSvgString`). Errors/success route to the status panel.
- `@resvg/resvg-js` ships a native `.node` binary: kept `external` in the main Vite build and packaged via `files`/`asarUnpack` in `electron-builder.json5`.

### Git Info (Repo panel)

Read-only git status for the open project, shown in the **Repo** sidebar panel (`src/features/MainSidebar/main-sidebar-repo.tsx`) and as the branch line of the project open/close button (`src/features/ProjectPicker/project-picker.tsx`).

- **Main process** (`electron/src/project/git.ts`): `getGitInfo(folderPath)` reads the repo via `simple-git` and returns a serializable `GitInfo` (plus `GitCommit`/`GitRemote`) — these shapes are deliberately **decoupled from simple-git's own types so the renderer never imports simple-git**. Exposed over IPC as `window.project.getGitInfo(folderPath)` (channel `get-git-info`). It is a **dumb reader; it never mutates the repository**. `simple-git` is pure JS, so unlike `@resvg/resvg-js` it stays **bundled** (not `external`) in the main Vite build.
- **`isRepo` / error semantics:** `isRepo: false` (with empty defaults) is returned **only** for a genuine non-repo folder — that is an expected state the renderer presents itself. A real git failure (git unavailable, locked index, permissions, corruption) is **re-thrown** so the renderer can surface it; do **not** collapse it into `isRepo: false`. `git.log()` is `.catch()`'d separately because it exits non-zero on an **unborn branch** (a fresh repo with no commits) — treat that as zero commits, not an error, otherwise a real repo gets mislabeled "not a repository".
- **Readers & project-relative paths:** besides `getGitInfo`, `git.ts` exposes `getFileGitHistory` (`--follow`; each `GitCommit` carries `path`/`oldPath?`), `getCommitLog(folder, skip, maxCount)` (paged, scoped with `-- .`), `getCommitFiles(folder, hash)` (`GitCommitFile[]`, works for the root commit) and `getFileAtRevision(folder, file, rev)` (`git show <rev>:./<file>`; `null` when the path doesn't exist at that revision — real failures re-throw). **Every path returned is project-relative** (= file ids) even when the project is a subfolder of the repo: the prefix comes from `git rev-parse --show-prefix`, entries outside the project are dropped, and log/show use `--relative`. Pure parsing/validation lives in `git.core.ts` (tested): the log is read via `git.raw` with a NUL-separated `--format`, rev/hash must match `/^(HEAD|[0-9a-f]{4,40})\^?$/` and file paths must be relative with no `..`/leading `-` (option-injection guard). Git runs with `GIT_OPTIONAL_LOCKS=0` (allow-listed via simple-git's `allowEnvironment`) so reads never rewrite `.git/index`; simple-git strips inherited `GIT_*` env vars itself.
- **State (`src/API/git-api/`):** the `gitAPI` slice holds `{ info, loading, error }`. Imperative API `git-api.ts`: `refreshGitInfo()` reads `projectAPI.folderPath`, fetches, and dispatches — and **re-checks `folderPath` after the `await`, dropping stale responses** so a slow fetch for a previous project can't overwrite the current one. `clearGitInfo()` runs on project close. Selectors in `git-api.selectors.ts` (`selectGitInfo`/`selectGitLoading`/`selectGitError`).
- **Single fetch owner:** every sidebar panel is **always mounted** (toggled via CSS `hidden`, never unmounted — see `main-sidebar.tsx`), so the Repo panel's `useEffect([projectFolder])` is the **one** place that calls `refreshGitInfo()` on project open/change. Other consumers (e.g. ProjectPicker) are **pure readers of the slice — do not add their own fetch**, or you reintroduce duplicate IPC round-trips. `openProject` deliberately does *not* fetch git info for the same reason.
- **Auto-refresh (`.git` watcher):** the same Repo-panel effect calls `window.project.watchGitRepo(folder)` and subscribes to `onGitChanged` → `refreshGitInfo()` (unsubscribe + `unwatchGitRepo()` on cleanup), and also refreshes on window `focus` (throttled 2 s; working-tree edits by other tools don't touch `.git`). Main (`electron/src/project/git-watcher.ts`, pure rules in `git-watcher.core.ts`) resolves real dirs via `git rev-parse --absolute-git-dir --git-common-dir` (worktrees/submodules), watches the git dir non-recursively + `refs/` recursively, ignores `*.lock`, `objects/`, `logs/`, debounces 300 ms; one watcher per webContents, replaced on re-watch, closed on unwatch/`destroyed`. This only works because git reads run with `GIT_OPTIONAL_LOCKS=0` (no index rewrite → no feedback loop). `refreshGitInfo()` is coalesced (≤1 in flight + 1 pending re-run); keep calling it after app actions — edits don't touch `.git`.
- **Repo panel interactions** (`src/features/MainSidebar/repo/`): changed-file rows open the file on click and reveal a hover "Show changes" button (`openFileHistory(id, "WORKTREE")`). Commits (`repo-commits.tsx`) are expandable; first expand lazily loads `getCommitFiles(hash)` (cached per hash, cleared on project change), and a file row calls `openFileHistory(path, hash)` only if the path exists in the project structure (`iconMeta`) and wasn't deleted. "Load more" pages `getCommitLog(skip, 20)`; extra pages/expansion reset when the project or head commit changes, in-flight responses are dropped via a project/head generation guard. Pure logic (filter, dedupe-merge, status colours) is in `repo-commits.core.ts`.
- **Blame:** `getFileBlame(folder, file)` (channel `get-file-blame`) runs `git blame --porcelain -- <file>` on the **working-tree file on disk** (cwd-relative path, so subfolder projects work) and returns `GitBlameLine[]` `{ line, hash, author, date (ISO), summary, content }`; uncommitted lines carry `UNCOMMITTED_HASH` (all zeros) and a file with no committed version (untracked, unborn branch) yields all-uncommitted lines; missing file / non-repo → `[]`. Parser + rules in `git.core.ts` (tested). Renderer: the per-file **Blame** toggle (menubar, only when `isRepo`; `aria-label="Toggle blame"`, `data-blame-state` off/loading/on/stale/error) lives in the `blameAPI` slice (`src/API/blame-api/`, entry deleted when off / file closed, re-keyed on rename). `useFileBlame(fileId, content)` is the only consumer hook: it calls `ensureBlameFresh`, which refetches when `gitAPI.info` identity changed (every save and `.git` change replaces it) and de-dupes across consumers; responses are dropped unless they are the file's newest request for the same project with Blame still on. **Dirty buffer = stale, not mapped:** blame describes the disk file, so whenever the buffer text differs from the blamed text (`blameMatchesContent`, a string compare re-run only when content/blame change) both displays are dimmed and the toggle shows "(outdated)"; the save → git refresh → refetch clears it. SOURCE (`monaco-editor/use-monaco-blame.ts`, styles in `blame.css` via theme CSS vars): one decoration set on the current model — per hunk an age-coloured gutter bar (`blame-bar blame-age-N`, native tooltip) + `lineNumberHoverMessage` (hash/summary), and an inline `after` "author · when" (`blame-annotation`) on its first line; rebuilt only on blame/file/toggle change, re-applied after a whole-content replacement (FORM→SOURCE sync) because tracked decorations would collapse to line 1; `blame-stale` class on the editor root dims it. FORM (`editor-form/field-blame.tsx`): `FieldBlameProvider` maps field paths to YAML line ranges of the **blamed text** (`yamlPathRanges`/`buildFieldBlame` in `src/lib/blame/blame.core.ts`, tested) and `FieldBlameIndicator` (`.field-blame-indicator`, `data-blame-field=<zodKey>`) shows the newest entry next to `SingleFieldLabel` and section titles, with a tooltip.
- **Write operations** (`electron/src/project/git-write.ts`, pure rules in `git-write.core.ts`, tested): a **separate module** — `git.ts` stays read-only. IPC `window.project.git*`: `gitStageFiles`/`gitUnstageFiles`/`gitDiscardFiles(folder, paths[])`, `gitCommit(folder, message, { all? })`, `gitFetch`/`gitPull`/`gitPush(folder)`, `gitSwitchBranch(folder, name)`, `gitCreateBranch(folder, name, { switch? })`, `gitAbortMerge(folder)` (plus read-only `gitListBranches` → `GitBranch[]` in `git.ts`). Every op returns **`GitWriteResult`** = `{ ok: true; summary? } | { ok: false; kind: "auth"|"conflict"|"rejected"|"nothing"|"dirty"|"network"|"invalid"|"error"; message }` — expected failures are results, only programmer errors (non-absolute folder, unsafe path) reject; `classifyGitError()` maps git's (forced-English, `LC_ALL=C`) output to `kind`. Commands run via `child_process.spawn`, **not simple-git** (it resolves non-zero exits with empty stderr, e.g. "nothing to commit", as success, and its `.env()` replaces the whole env, dropping HOME/SSH_AUTH_SOCK). **Non-interactive env** (`buildWriteEnv`): inherited env minus `GIT_*`/editor/pager/locale vars, plus `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=:`, `GCM_INTERACTIVE=never`, `-c credential.interactive=false`, and `GIT_SSH_COMMAND="ssh -o BatchMode=yes"` unless the user set `GIT_SSH(_COMMAND)` or `core.sshCommand`; once git exits, a helper holding the pipes open (ssh ControlPersist) gets a 2 s drain grace, then the run settles with git's exit code; network ops have a 60 s idle / 15 min hard timeout, quick local ops 120 s, and commit/switch/`merge --abort` (hooks, big trees) 30 min (`LONG_LOCAL_TIMEOUT_MS`) — all process-group kills. Paths are project-relative (git runs with the project folder as cwd, `--literal-pathspecs`), so subfolder projects work; ops are serialized per folder. **Safety:** never `--force`, `reset --hard`, `clean`, `push --force`; discard restores tracked files from the index and **deletes only paths `git ls-files --others --exclude-standard` lists exactly** (never ignored files/dirs); push refuses when behind (as of last fetch) and sets upstream only on a first push with exactly one remote; pull is `--no-rebase --ff --no-edit`; commit refuses staged files outside a subfolder project (outside a merge) and refuses while any path is unmerged (checked in main **before** "Commit all"'s `add --update`, which would otherwise mark conflicted files resolved, markers included). `GitInfo`'s status groups (`staged`/`modified`/`deleted`/`not_added`/`conflicted`/`unstaged`) come from pure `groupStatusFiles(status.files)` (`git.core.ts`), **not** simple-git's own buckets, which drop staged renames (`R `) and `MD`/`AD`. `GitInfo` also carries `localBranches`, `mergeInProgress` (MERGE_HEAD), `upstreamGone`, `hasCommits` (HEAD resolves — repo-wide; use it, not the project-scoped `commits`, for "unborn" checks) `unstaged` (paths with worktree changes), `conflictedOutside` (repo-root paths of conflicts outside a subfolder project — they block a commit, so the merge banner and commit box count them) and `stagedRenames` (new → old project path; Unstage also restores the old path). Running git write children are tracked and killed (`killAllGitWrites`) on window `closed` / app `will-quit`. Callers must `refreshGitInfo()` after every write op (the watcher also catches it). Repo panel sections: `repo/branch-section.tsx` (`BranchSection`, `RemotesSection`), `repo/changes-section.tsx` (`ChangesSection`), `repo/repo-commits.tsx`; `main-sidebar-repo.tsx` is a thin shell owning the watcher effect.
- **Staging & commit** (`repo/changes-section.tsx`, `repo/commit-box.tsx`, `repo/changes-discard-dialog.tsx`, pure rules + tests in `repo/changes-actions.core.ts`; imperative wrappers in `src/API/git-api/git-write-api.ts`): hover row actions (Stage/Unstage/Discard, aria-labels `Stage <id>` etc.; Stage/Discard only for `actionPaths` = `unstaged` ∪ untracked — a fully staged change has nothing to discard, and staging an already-staged deletion makes git reject the pathspec) and group-header bulk actions (`Stage all <Group>`…); **Discard is always confirmed** (Radix Dialog — no alert-dialog primitive is installed; untracked files listed as "will be deleted") and afterwards also calls `refreshProjectStructure()` + `reloadOpenFilesFromDisk()`. Conflicted rows offer "Mark resolved" (= stage), disabled while `hasConflictMarkers()` is true for the live open-editor content (else disk). The commit box commits the index ("Commit") or, with nothing staged, tracked changes via `all: true` ("Commit all", tracked files only); it stays enabled with nothing staged during a merge (concludes it) or when only unsaved editor edits exist, and `all` snapshots the index (`write-tree`) and restores it (`read-tree`) if the commit fails; if any open editor is dirty it prompts Save all and commit / Commit without saving / Cancel. `git-write-api.ts` functions return the `GitWriteResult`, route errors (and success summaries for commit/discard) to the status panel and always `refreshGitInfo()`; the section's single `busy` flag blocks double-submit.
- **Sync & branches** (`repo/branch-section.tsx` + `repo/branch-create-dialog.tsx`, `repo/sync-dirty-dialog.tsx`, `repo/sync-merge-banner.tsx`; pure rules + tests in `repo/sync-actions.core.ts` (button enablement) and `repo/branch-name.core.ts` (client-side `check-ref-format`-like validation; main re-validates); imperative wrappers in `src/API/git-api/git-sync-api.ts`): Fetch / Pull / Push buttons (aria-labels `Fetch`/`Pull`/`Push`; Pull only when behind as of the last fetch, Push when ahead or when the branch has no / a gone upstream, never while behind or merging), branch switcher dropdown (`Switch branch`; `localBranches`, or `info.branch` alone on an unborn branch) with "Create branch…" (name + "Switch to it"), and the **merge-in-progress banner** (conflicted count + "Abort merge", confirmed). `git-sync-api.ts` runs **one op at a time** (module state exposed via `useGitSyncState()` — `busy` drives spinners/disabling, `lastError` the inline error with an auth/network hint about credential helper / SSH agent), reports to the status panel and refreshes git info. **Pull / switch / abort refuse to run over dirty editors** (the UI prompts "Save all and continue"; the API re-checks) and afterwards — even on failure, since a conflicting merge writes markers — call `reloadOpenFilesFromDisk()` then `refreshProjectStructure()`. **Open-editor reload** (`src/API/editor-api/reload-open-files.ts`, decision in `reload-open-files.core.ts`): re-reads every open non-new file; clean + changed → `applyDiskContentToOpenFile()` (`setFileContent` without `fromSource` so Monaco applies it as an undoable external edit — background models too, via `pushEditOperations` in `getOrCreateModel` — then `markFileSaved` with the new `mtimeMs`; forms re-parse + `formSync` bump, the pre-reload form pushed onto FORM undo; content that doesn't parse sets `EditedFile.formStale` — FORM shows a notice instead of the stale form and save uses the content — cleared when it parses again); only mtime moved → baseline refreshed; vanished → closed with a status message; dirty → left alone, warned if the disk copy changed/vanished (save's mtime check then asks). Coalesced, safe to call any time (no focus trigger yet). **Conflict markers** (`hasConflictMarkers` in `src/API/editor-api/conflict-markers.core.ts`, complete `<<<<<<<`/`=======`/`>>>>>>>` hunk at column 0): the FORM pane renders a "This file has merge conflicts — resolve them in SOURCE" notice instead of mounting the form (so no YAML parse), files with markers open on / are switched to SOURCE with FORM and DRAWIO hidden (`viewsForConflictedFile`, `setFileActiveViews`; drawio autosaves are also ignored while markers are present, and pull/switch/abort refresh git info *before* reloading so `conflicted` is current), and the menubar shows a "Conflicts" badge — via `isConflictedFile`: object (FORM) files by markers alone, any other file (Markdown/SQL may *document* a hunk) only when it is also in `gitAPI.info.conflicted`.

### File Lifecycle

1. User clicks a file in the sidebar tree → `openFileById()` in `editor-api.ts`
2. Renderer calls `window.project.getFileContent()` (IPC over context bridge)
3. File content added to `editorAPI.editors[n].editedFiles` as an `EditedFile`
4. When saving in FORM mode: `saveEditedFile()` serializes `editorForms[fileId]` back to YAML via the `yaml` library and writes via IPC

### IPC Pattern

Main process registers handlers in `setupIPCMain()` using `ipcMain.handle(channel, handler)` — handlers return a value or Promise directly. The context bridge (`electron/src/context-bridges/`) wraps these as `window.project.*` calls on the renderer side.

**Push events (main → renderer)** are declared in `EVENT_CHANNELS` (`ipc-contract.ts`, typed by `ProjectEventContract`; `window.project` is `ProjectApi = ProjectIpcContract & ProjectEventContract`). The preload exposes each as `window.project.onX(cb) => unsubscribe` (`ipcRenderer.on`/`removeListener`); main emits with `webContents.send(EVENT_CHANNELS.onX)`. Methods that need the calling window (`watchGitRepo`/`unwatchGitRepo`) are in `senderHandlers` in `electron/src/project/index.ts`, which receive `event.sender` as first arg and are still contract-typed.

### UI Components

`src/components/ui/` contains shadcn-style components (Radix UI primitives + Tailwind). Custom additions:
- `treeview/` — file explorer tree with keyboard navigation and context menus
- `tag-input/` — multi-value tag input
- `reference-input.tsx` — cross-file reference picker
- `section.tsx` — collapsible section wrapper used in forms

### Treeview Architecture

The treeview deliberately breaks standard React patterns for fine-grained per-node render control. Understanding this is required to edit it correctly.

**Component hierarchy:**
```
Treeview.tsx (React.memo)
└── Tree.tsx → useTree() hook
    └── TreeContainer.tsx (react-window List — owns scrolling)
        └── TreeRow.tsx[] (virtualized rowComponent, index-keyed)
            └── TreeNode.tsx → NodeContextMenu
```

**Key files:**
- `src/components/ui/treeview/tree/controllers/tree-controller.ts` — central state: selected, expanded, focused, dragged, visible nodes
- `src/components/ui/treeview/tree/controllers/node-controller.ts` — per-node state and event handlers
- `src/components/ui/treeview/tree/hooks.ts` — `useTree()` and `useNode()` hooks
- `src/components/ui/treeview/tree/tree-container.tsx` — hosts the `List`, focus-scroll effect, drag auto-scroll, `TREE_ROW_HEIGHT`
- `src/components/ui/treeview/tree/tree-row.tsx` — react-window rowComponent (no own memo — the List memoizes it)
- `src/API/GUI-api/main-sidebar-api.ts` — global tree reference + `update_MAIN_SIDEBAR_EXPLORER_TREE()`

**Virtualization (react-window v2):** `TreeContainer` renders `tree.visibleNodes` through a react-window `List` (`rowComponent={TreeRow}`, fixed `TREE_ROW_HEIGHT = 24` — must match `h-6` in `tree-node.tsx`). The List's root div **is** the scroll container (`role="tree"` rides the prop spread; no Radix ScrollArea — global scrollbar CSS styles it). Consequences to respect when editing:
- **Off-screen rows are unmounted**, so a node's captured `setRenders` may belong to a dead fiber. Rows are also **index-keyed** — after any structural change `visibleNodes[index]` can be a different node. Both are handled by `rowProps={{ tree, epoch: tree.renders }}`: any tree-level `render()` changes `epoch`, which makes the List re-render **all mounted rows** (they re-read controller state at render time). Per-node `node.update()` still gives fine-grained repaints for mounted rows.
- **Focus/scroll-into-view** is container-driven: `addFocusedNode` bumps `focusEpoch` + `render()` (even when focus is unchanged, so repeated End/type-ahead re-scrolls); a `TreeContainer` effect calls `listRef.scrollToRow({index})`, and the row's own effect performs the DOM `.focus()` once mounted. Never rely on a row-level effect alone for anything that must act while the row is off-screen.
- **Drag auto-scroll:** a single `onDragOver` on the List root (row events bubble to it) runs a rAF loop when the pointer is within `DRAG_SCROLL_EDGE` (36px) of the viewport edge, speed scaling to `DRAG_SCROLL_MAX_SPEED` (14px/frame); a 400ms watchdog stops it when dragover events cease. Internal drags only (`tree.draggedNodes` non-empty).

**The controller pattern — how state and rendering work:**

All tree state lives in `TreeController` and `NodeController` class instances, not in React state. React is only used as a render trigger via a dummy counter:

```typescript
// hooks.ts — controller is created ONCE; empty deps are intentional
const tree = useMemo(() => new TreeController(data, renders, setRenders), []);

// tree-controller.ts — forces a React re-render by incrementing the counter
private render() { this.setRenders(++this.renders); }
```

Each `NodeController` holds its own `setRenders` so it can re-render only its own `TreeRow` without touching siblings.

**Rule:** Never add `useState` or `useReducer` inside treeview components for tree-level state. Add state to `TreeController` or `NodeController` and call `this.render()` or `node.render()` to propagate it.

**How external code updates the tree:**

The controller is stored in a module-level global in `main-sidebar-api.ts`:
```typescript
export const MAIN_SIDEBAR_EXPLORER_TREE: { tree?: TreeController } = {};
```
`update_MAIN_SIDEBAR_EXPLORER_TREE()` reads `projectAPI.projectStructure` from the Redux store and calls `tree.updateTreeData()` directly — React props are not involved. This is called from `project-api.ts` after any file/folder create or delete IPC call.

**Rule:** To push a structural update into the tree from outside React, call `update_MAIN_SIDEBAR_EXPLORER_TREE()` (or add a similar method to `TreeController` and call it through the global reference). Do not try to pass new props down.

**Adding new context menu items:**

Context menu commands are supplied as the `nodeContextCommands` prop (a function `(node: NodeController) => Commands`). The prop is stored on the controller instance (`tree.nodeContextCommands`) and called at render time in `NodeContextMenu`. Add new items inside the callback at the usage site — `main-sidebar-explorer.tsx` for the project tree.

**Git decorations (Explorer tree only):** `TreeController.gitDecorations` (`{ status: Map<id, GitFileStatus>, dirtyFolders: Set<id> }`, built by pure `tree/git-decorations.core.ts`; precedence conflicted > modified > staged > untracked) is set via `setGitDecorations()`, which does one tree `render()` and skips when unchanged. `NodeController.gitStatus` / `hasGitChanges` look it up by id at render time, so nodes rebuilt by `updateTreeData` need no re-push. `main-sidebar-api.ts` subscribes to the store and pushes `selectGitInfo` into the Explorer tree (and on tree creation); the Plugins/AI trees never get decorations. Rows expose `data-git-status` on the name and `data-git-dirty-folder` on the folder dot.

**Usage sites:**
- `src/components/main-sidebar/main-sidebar-explorer.tsx` — project file tree; double-click opens files, selection dispatches `activeContext`
- `src/components/main-sidebar/main-sidebar-plugins.tsx` — plugins tree (folders read-only)
- `src/components/ui/reference-input.tsx` — file picker dialog inside forms
