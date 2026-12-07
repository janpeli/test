# Diagram Export (canvas)

> Part of the project docs — index in [CLAUDE.md](../CLAUDE.md).

## Diagram Export (canvas)

The canvas menubar's export button (shown only when the CANVAS view is active) opens `modal-export-canvas.tsx` (PNG/SVG, transparent/white background, 1–4× scale, live preview).

- **One Mermaid config** for canvas, preview, and export: `src/lib/canvas/mermaid-init.ts` `initMermaid(isDark)` sets `htmlLabels:false` so labels render as native SVG `<text>`, not `<foreignObject>` — required because the rasteriser ignores `<foreignObject>`. This makes the export pixel-identical to the on-screen canvas.
- **Pure SVG helpers** live in `src/lib/canvas/export-image.core.ts` (no app/mermaid imports, esbuild-testable): `getDiagramSize`, `pinSvgSize`, `injectBackground`, `prepareSvgString`, `stripCanvasExtension`. `export-image.ts` adds the mermaid-bound `renderDiagramSvg` and re-exports the core.
- **Rasterisation runs in the main process** with `@resvg/resvg-js` (`exportImageFile` / `rasterizeSvgToPng` in `electron/src/project/project.ts`, IPC `export-image` → `window.project.exportImage`). resvg is headless (no BrowserWindow/canvas), so there's no screen-size clamp, paint-timing race, or transparency loss. PNG: `fitTo:{mode:"zoom",value:scale}` + `background`; SVG: written verbatim (renderer bakes size/background via `prepareSvgString`). Errors/success route to the status panel.
- `@resvg/resvg-js` ships a native `.node` binary: kept `external` in the main Vite build and packaged via `files`/`asarUnpack` in `electron-builder.json5`.
