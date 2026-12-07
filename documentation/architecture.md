# Architecture: processes, IPC, file lifecycle

> Part of the project docs — index in [CLAUDE.md](../CLAUDE.md).

## Two Processes

**Main process** (`electron/`): Node.js, handles filesystem and IPC.
- `electron/main.ts` — creates the BrowserWindow, installs devtools extensions, calls `setupIPCMain()`
- `electron/preload.ts` — sets up context bridges, exposes `window.project.*` to the renderer
- `electron/src/project/` — all IPC handlers (open folder dialog, read/write files, manage project structure)
- `electron/src/project/plugin-definitions.ts` — scans `data/plugins/` directory, copies/removes plugins per project

**Renderer process** (`src/`): React SPA.

## IPC Pattern

Main process registers handlers in `setupIPCMain()` using `ipcMain.handle(channel, handler)` — handlers return a value or Promise directly. The context bridge (`electron/src/context-bridges/`) wraps these as `window.project.*` calls on the renderer side.

**Push events (main → renderer)** are declared in `EVENT_CHANNELS` (`ipc-contract.ts`, typed by `ProjectEventContract`; `window.project` is `ProjectApi = ProjectIpcContract & ProjectEventContract`). The preload exposes each as `window.project.onX(cb) => unsubscribe` (`ipcRenderer.on`/`removeListener`); main emits with `webContents.send(EVENT_CHANNELS.onX)`. Methods that need the calling window (`watchGitRepo`/`unwatchGitRepo`) are in `senderHandlers` in `electron/src/project/index.ts`, which receive `event.sender` as first arg and are still contract-typed.

## File Lifecycle

1. User clicks a file in the sidebar tree → `openFileById()` in `editor-api.ts`
2. Renderer calls `window.project.getFileContent()` (IPC over context bridge)
3. File content added to `editorAPI.editors[n].editedFiles` as an `EditedFile`
4. When saving in FORM mode: `saveEditedFile()` serializes `editorForms[fileId]` back to YAML via the `yaml` library and writes via IPC
