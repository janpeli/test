# Architecture: processes, IPC, file lifecycle

> Part of the project docs — index in [CLAUDE.md](../CLAUDE.md).

## Two Processes

**Main process** (`electron/`): Node.js, handles filesystem and IPC.
- `electron/main.ts` — creates the BrowserWindow, installs devtools extensions, calls `setupIPCMain()`. `guardNavigation` denies every new window and every navigation away from the app page; http(s)/mailto links go to the system browser via `shell.openExternal`, anything else is dropped (links in file content must never load inside Electron). Two kinds of window are allowed, both drawio output: a blank one (`window.open()` → `about:blank`), which drawio's print/preview writes into, and a `blob:drawio://…` URL (drawio's `openInNewWindow` for exported images). Both get no preload and the same guard
- `electron/preload.ts` — sets up context bridges, exposes `window.project.*` to the renderer
- `electron/src/project/` — all IPC handlers (open folder dialog, read/write files, manage project structure)
- `electron/src/project/plugin-definitions.ts` — scans `data/plugins/` directory, copies/removes plugins per project

**Renderer process** (`src/`): React SPA.

## IPC Pattern

Main process registers handlers in `setupIPCMain()` using `ipcMain.handle(channel, handler)` — handlers return a value or Promise directly. The context bridge (`electron/src/context-bridges/`) wraps these as `window.project.*` calls on the renderer side.

**Push events (main → renderer)** are declared in `EVENT_CHANNELS` (`ipc-contract.ts`, typed by `ProjectEventContract`; `window.project` is `ProjectApi = ProjectIpcContract & ProjectEventContract`). The preload exposes each as `window.project.onX(cb) => unsubscribe` (`ipcRenderer.on`/`removeListener`); main emits with `webContents.send(EVENT_CHANNELS.onX)`. Events may carry payload arguments (the preload forwards them, dropping the `IpcRendererEvent`). Methods that need the calling window (`watchGitRepo`/`unwatchGitRepo`, `terminal*`) are in `senderHandlers` in `electron/src/project/index.ts`, which receive `event.sender` as first arg and are still contract-typed.

## File Lifecycle

1. User clicks a file in the sidebar tree → `openFileById()` in `editor-api.ts`
2. Renderer calls `window.project.getFileContent()` (IPC over context bridge)
3. File content added to `editorAPI.editors[n].editedFiles` as an `EditedFile`
4. When saving in FORM mode: `saveEditedFile()` serializes `editorForms[fileId]` back to YAML via the `yaml` library and writes via IPC

## Session restore

Remembered across restarts:
- **Last project** — folder path in `localStorage` (`last-project-folder`, `last-project.core.ts`). Saved by `openProject`, cleared by `closeProject`, and by `restoreLastProject` when the folder or its `project.yaml` is gone (`isProjectGone`: ENOENT/ENOTDIR). Any other failed open keeps it (the folder may be temporarily unavailable), and a project already open stays open. `restoreLastProject()` runs once from `src/main.tsx`, beside the live UI. Each open/close takes a request number (`requestSeq`) and records it in `committedRequest` once it actually replaces or closes the project. An open drops out after any await once a *newer* request has committed. A newer open that fails or is cancelled supersedes nothing, so a startup restore still loading carries on and restores its tabs.
- **Open tabs** — per project, in `localStorage` (`open-tabs:<folder>`, `src/API/editor-api/open-tabs.ts` + `.core.ts`): tab order, active tab, editor split, views, pane sizes, product. Saved by a store subscriber that is paused while a project opens/closes (so an empty editor never overwrites the saved tabs). Closing or switching projects with unsaved edits asks first (`confirmLeaveProject`: Save all / Don't save / Cancel), while the old project is still the open one so saves land in its folder. It is refused, with a warning, while another flow's modal is open (close-unsaved, file-conflict, unsaved-changes, or a switch prompt already showing or saving), so that flow is never left half done. If Save all hits a file conflict, the switch waits: Overwrite saves the rest and goes on, while Cancel (or a failed overwrite) stays and reports how many files are still unsaved; then all its tabs are closed (file ids are project-relative: a leftover tab would save into the new project). `openProject` then calls `restoreTabs`, which merges with whatever is already open (`mergeEditors`; open tabs keep focus and content); contents are always re-read from disk, missing files skipped. Tabs that fail to read for another reason are reported and stay remembered (`withUnreadTabs`). If a restored file has conflict markers, `restoreTabs` awaits `refreshGitInfo()` before choosing its view. Unsaved edits and never-saved files are not remembered.
- **Window size/position/maximized** — `window-state.json` in `userData`, written on window close (`electron/main.ts`). With fractional display scaling Electron reports bounds slightly larger than requested, so `boundsToSave` (`window-state.core.ts`) keeps each saved value whose difference is only rounding (per field: a move must not save the inflated size); saving reported bounds verbatim grows the window on every launch.
- **Theme** — see [theme.md](theme.md).
