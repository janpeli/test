# Editor Modes

> Part of the project docs — index in [CLAUDE.md](../CLAUDE.md).

## Editor Modes

`ContentEditor` renders all panes simultaneously, toggling visibility via `aria-hidden` and inline `width: 0`. When two or more views are active the panes split horizontally with a draggable resize bar.

**Narrow editor = one pane.** When the editor area is narrower than `NARROW_EDITOR_PX` (900px, `src/lib/pane-layout.core.ts`, measured by a ResizeObserver on the `ContentEditor` root), only the **most recently opened** view is displayed — `activeViews` is ordered by opening, its last entry wins. `activeViews` itself is not changed, so widening restores the split. In narrow mode the menubar toggles call `switchFileView` instead of `toggleFileView`: an open view is moved to the end, a closed one **replaces** the displayed (last) one, so switching while narrow doesn't grow the split that returns on widening. Programmatic openers of transient panes (`openFileHistory` → `setFileHistorySelection`, compare → `setFileCompareTarget`) always use `focusView` (add/move to the end) even when narrow, so closing HISTORY/COMPARE brings back the view that was displayed before. Panes are kept mounted at zero width when hidden — except COMPARE, mounted on first use per file (see [compare-view.md](compare-view.md)). Anything that depends on a pane actually being on screen must use `useDisplayedViews(editorIdx)` / `EditorLayoutContext` (`src/features/Editor/editor-layout.ts`), not raw `activeViews`.

- **SOURCE** — Monaco editor, raw file content
- **FORM** — Dynamic form generated from plugin JSON Schema. `RenderFormField` recurses through schema properties, routing to typed field components.
- **MARKDOWN** — `markdown-it` HTML preview; read-only
- **CANVAS** — Mermaid diagram preview (`mermaid` v11); live-renders the file content as a diagram. A `*.can.md` file holds **raw Mermaid source, not fenced markdown** — `canvas-editor.tsx` passes `content.trim()` straight to `mermaid.render()`. Anything that writes canvas content (e.g. a basic product's `*.can.njk` template, or drag-to-insert) must emit bare Mermaid compatible with the rest of the file (e.g. an `erDiagram` entity block), not a ```` ```mermaid ```` block.
- **PRODUCT** — Read-only Monaco view of a *product*: a Nunjucks template (declared on the object type in `config.yaml`) rendered against the object's data. See [plugins-and-products.md](plugins-and-products.md#products).
- **DRAWIO** — Full drawio diagram editor for `*.drawio` XML files, embedded in an iframe. See [drawio.md](drawio.md).
- **DBML** — Interactive diagram editor for `*.dbml` files (`src/features/Editor/dbml-editor/`). Per-file view state (positions, "Keys only") lives in the layout sidecar; the dotted background grid toggle is an app-wide preference in localStorage (`dbml-show-grid-dots`, default on, `src/lib/dbml/dbml-view-prefs.core.ts`). Each open editor reads it on mount, so a toggle doesn't propagate live to another open DBML pane. TableGroups render in their DBML `[color: #hex]` (written back to source by the header swatch, `setTableGroupColor`, which finds the header with a string/comment-aware scanner, so multi-line headers work and DBML quoted in notes or comments is never edited; if the header can't be found the editor shows a dismissible notice instead of silently reverting the swatch), else a name-hashed `GROUP_PALETTE` color (`groupColor` in `dbml-layout.core.ts`) that is never written to the file; the SVG export uses the same helper.
- **HISTORY** — Git history of the open file, toggled from the menubar for any file (not part of `modes`). Full details: [history-view.md](history-view.md).
- **COMPARE** — Read-only diff of the open file against another file, its saved version or clipboard text; shown via the Compare menu / context menus (not part of `modes`). Full details: [compare-view.md](compare-view.md).

`EditorModeType`: `"SOURCE" | "FORM" | "MARKDOWN" | "PRODUCT" | "CANVAS" | "DRAWIO" | "DBML" | "HISTORY" | "COMPARE"`

`createEditedFile()` in `editor-api.ts` assigns modes by file type:
- `*.can.md` — detected by `name.endsWith(".can")` → `["SOURCE", "CANVAS"]`
- `*.drawio` → `["SOURCE", "DRAWIO"]` (opens on `DRAWIO` alone; SOURCE shows the raw XML with Monaco's `xml` language)
- `*.md` / `*.markdown` → `["SOURCE", "MARKDOWN"]`
- everything else → `["SOURCE", "FORM"]`, plus `"PRODUCT"` when the object type declares products
