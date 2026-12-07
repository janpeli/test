# Plugins & Products

> Part of the project docs — index in [CLAUDE.md](../CLAUDE.md).

## Plugin System

See [`data/plugins/PLUGIN_GUIDE.md`](../data/plugins/PLUGIN_GUIDE.md) for the full plugin authoring reference.

Plugins live in `data/plugins/<plugin-dir>/` and each has:
- `config.yaml` — declares `name`, `uuid`, `target_db`, `parser`, and `base_objects` (each with a `name`, `sufix`, `archetype`, and `definition` pointing to a JSON Schema file)
- The JSON Schema defines the form structure rendered in the editor

When a project is opened, its `plugins/` subdirectory is scanned. Plugin schemas are loaded and drive dynamic form generation via `src/lib/JSONSchemaToZod/` (JSON Schema → Zod → react-hook-form).

## Products

A **product** is a Nunjucks template bound to an object type; rendering it against an object's data produces a text artifact (e.g. Oracle table DDL). Authoring lives entirely in plugin files — see `data/plugins/PLUGIN_GUIDE.md` §1a. Object types declare `products[]` under their `base_object` in `config.yaml`; `loadPlugin()` (`electron/src/project/plugins.ts`) inlines each product's template source the same way it inlines `definition`/`template`.

Rendering runs in the **main process**, not the renderer: Nunjucks compiles templates with `eval`/`new Function`, which the renderer CSP (`script-src 'self'` in `index.html`) forbids. `electron/src/project/products.ts` holds the configured Nunjucks `Environment` (`autoescape: false`, `throwOnUndefined: false`, `trimBlocks`/`lstripBlocks` on) and `renderProduct()`, exposed over IPC as `window.project.renderProduct({ template, context })` (channel `render-product`).

Renderer flow:
- Selectors (`editor-api.selectors.ts`): `selectOpenFileProducts` (resolves products via the file's `plugin_uuid` + `sufix`), `selectOpenFileActiveProduct` (defaults to the first product), and `selectOpenFileData` (the template context: **live `editorForms[fileId]` first**, falling back to `yaml.parse(content)` — so the view updates as the form is edited, before save).
- `product-editor.tsx` — read-only Monaco pane + copy button, rendered as a normal split pane in `content-editor.tsx`. It calls `resolveProductContext()` then `window.project.renderProduct` (debounced, race-guarded) whenever the template or data changes.
- The menubar (`content-editor-menubar.tsx`) renders PRODUCT as its own **button group** (one toggle per product, next to the mode toggles) rather than a single mode toggle; clicking a product opens the pane / switches product / clicking the visible one hides it. The active product is stored per file as `EditedFile.activeProductName`.

**Reference resolution (`src/lib/products/resolve-references.ts` + pure `resolve-references.core.ts`):** `selectOpenFileData` returns the object's *own* data; `resolveProductContext()` then walks it (in the renderer) and resolves cross-file refs **one level deep** before rendering. The pure walk (`resolveReferences(data, load, opts)`) lives in `resolve-references.core.ts` with no app imports so it is unit-testable; the `.ts` wrapper supplies the store-bound `loadObjectData` loader and the dev warning — a `{ $reference: id }` node becomes the referenced object's data (so templates read `c.referenced_table.general.name`), a `{ $sub_reference: [..] }` node becomes its array. Reuses `getFileContentById` (prefers live `editorForms[id]`), guards cycles/missing files, and `console.warn`s on an unresolved ref in dev. Main's `renderProduct` stays a dumb template renderer.

**Canvas drag-to-insert (`src/lib/products/canvas-insert.ts`):** the treeview drag (`node-controller.ts` `handleDragStart`) sets a separate `application/x-model-object` payload (single node id) alongside the internal-reorder `custom/treeDraggNodes` key, so move behaviour is untouched. `canvas-editor.tsx` adds `onDragOver`/`onDrop`; on drop, `insertObjectIntoCanvas()` finds the object's **basic** product (`products[].basic === true`), resolves its context, renders it, and **appends** the Mermaid text via `setFileContent` (seeding the owning plugin's `default_canvas_type`, falling back to `erDiagram`, as the header on an empty canvas). Object types with no basic product are a graceful no-op.

**Default canvas type:** a plugin may declare a top-level `default_canvas_type` in `config.yaml` (a Mermaid diagram keyword, e.g. `erDiagram`). When a canvas (`*.can.md`) is created in a model belonging to that plugin, `createCanvasFileInParent()` (`project-api.ts`) seeds the file's first line with that keyword instead of the generic `CANVAS_INITIAL_CONTENT` flowchart placeholder. The field is optional on the `Plugin` interface (`electron/src/project/index.ts`) and is picked up automatically by `loadPlugin()`'s `yaml.parse` (no inlining needed since it is a scalar).
