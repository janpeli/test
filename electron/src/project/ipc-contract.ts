// Single source of truth for the project IPC surface.
//
// Three layers derive from this file so they can never drift:
//   1. Main    — `setupIPCMain()` (./index.ts) registers one `ipcMain.handle`
//                per contract method, type-checked against `ProjectIpcContract`.
//   2. Preload — the context bridge (../context-bridges) builds the exposed
//                `window.project.*` object by looping over `METHOD_CHANNELS`.
//   3. Renderer — `src/index.d.ts` types `window.project` as `ProjectIpcContract`.
//
// Everything here is either a plain type (erased at build time) or the
// `METHOD_CHANNELS` string map, so importing this file into the preload bundle
// pulls in none of the main-only dependencies (nunjucks, simple-git, resvg, …):
// every cross-module import below is `import type` and therefore elided.

import type { ExportImageProps } from "./project";
import type { RenderProductProps, RenderProductResult } from "./products";
import type { SearchProjectProps, SearchResult } from "./search";
import type {
  GitInfo,
  GitCommit,
  GitCommitFile,
  GitBlameLine,
  GitBranch,
} from "./git";
import type {
  GitWriteResult,
  GitCommitOptions,
  GitCreateBranchOptions,
} from "./git-write";
import type {
  ValidationResult,
  ReloadPluginProps,
  CreatePluginFileProps,
} from "./plugin-validator";
import type { PluginListType } from "./plugin-definitions";

// ---------------------------------------------------------------------------
// Domain + request/response shapes.
//
// These formerly lived in ./index.ts; they moved here so the contract can
// reference them without importing from ./index.ts (which imports the runtime
// `METHOD_CHANNELS` from this file). ./index.ts re-exports every one of them,
// so existing imports from "electron/src/project" keep resolving unchanged.
// ---------------------------------------------------------------------------

export type ProjectStructure = {
  id: string;
  isOpen: boolean;
  name: string;
  isFolder: boolean;
  isLeaf: boolean;
  children?: ProjectStructure[];
  sufix: string;
  plugin_uuid: string | null;
  isModel?: boolean;
};

export interface ProductDefinition {
  // Display name shown in the PRODUCT dropdown.
  name: string;
  // Path to the template file on disk; replaced with the file's contents
  // (the Nunjucks template source) after the plugin is loaded.
  definition: string;
  // Optional Monaco language id for syntax highlighting (e.g. "sql").
  language?: string;
  // Marks the product used when an object is dragged onto a Mermaid canvas.
  basic?: boolean;
  // Marks the product used when an object is dragged onto an open DRAWIO
  // diagram. Separate from `basic` (Mermaid canvas) since the two targets
  // need unrelated template syntax — an object type may declare either,
  // both, or neither.
  basic_drawio?: boolean;
  // Marks the product used when an object is dragged onto an open DBML
  // diagram (*.dbml). Separate from `basic`/`basic_drawio` for the same
  // reason — unrelated template syntax, independently opt-in per object type.
  basic_dbml?: boolean;
}

interface BaseObject {
  name: string;
  definition: string;
  template: string;
  archetype: "entity" | "relation";
  sufix: string;
  products?: ProductDefinition[];
  icon?: string;
}

export interface Plugin {
  target_db: string | null;
  parser: string | null;
  base_objects: BaseObject[];
  model_schema: string;
  uuid: string;
  name: string;
  // Default Mermaid diagram keyword (e.g. "erDiagram") seeded at the start of a
  // newly created canvas file in a model belonging to this plugin.
  default_canvas_type?: string;
}

export type SaveFileProps = {
  filePath: string;
  folderPath: string;
  content: string;
  // Optimistic-concurrency guard: the mtime (ms) the renderer last read/saved.
  // When > 0 the main process refuses to write if the on-disk mtime differs
  // (external change). Omit/0 for new files or a user-confirmed overwrite.
  expectedMtimeMs?: number;
  // For a file created in the editor and never saved: refuse (conflict) if a
  // file already exists at the path — e.g. a pull brought one in meanwhile.
  expectAbsent?: boolean;
};

// Structured result because a write refusal is an expected outcome (the file
// changed on disk), not an error. On success the fresh post-write mtime is
// returned so the renderer can update its baseline.
export type SaveFileResult =
  | { ok: true; mtimeMs: number }
  | { ok: false; conflict: true; currentMtimeMs: number };

export type CreateProjectProps = { folderPath: string; projectName: string };

export type CreateFolderProps = {
  projectPath: string;
  relativeFolderPath: string;
};

export type CopyPluginProps = { destinationFolderPath: string; uuid: string };

export type DeleteFileProps = { folderPath: string; filePath: string };

export type DeleteFolderProps = {
  folderPath: string;
  folderRelativePath: string;
};

export type MoveProjectNodeProps = {
  folderPath: string;
  srcPath: string;
  destFolderPath: string;
};

export type CopyProjectNodeProps = {
  folderPath: string;
  srcPath: string;
  destPath: string;
};

export type RenameProjectNodeProps = {
  folderPath: string;
  srcPath: string;
  newName: string;
};

// ---------------------------------------------------------------------------
// The contract.
//
// One method per IPC channel. Arg/result types differ per method, so this is
// spelled out explicitly rather than generated. `METHOD_CHANNELS` below is
// typed as `Record<keyof ProjectIpcContract, string>`, so the compiler forces
// exactly one channel name per method here (no missing, no extra).
// ---------------------------------------------------------------------------

export type ProjectIpcContract = {
  openFolderDialog: () => Promise<string>;
  getFolderContents: (folderPath: string) => Promise<string[]>;
  getProjectStructure: (folderPath: string) => Promise<ProjectStructure>;
  getFileContent: (props: {
    filePath: string;
    folderPath: string;
  }) => Promise<{ content: string; mtimeMs: number }>;
  // Like getFileContent, but resolves to null instead of rejecting when the
  // file does not exist — for files whose absence is expected (e.g. the DBML
  // diagram's sidecar layout before first save), so no ENOENT is logged.
  getOptionalFileContent: (props: {
    filePath: string;
    folderPath: string;
  }) => Promise<{ content: string; mtimeMs: number } | null>;
  // Opens a file in the OS-default application instead of reading its content
  // into the editor. Returns "" on success, or the OS error message.
  openFileExternally: (props: {
    filePath: string;
    folderPath: string;
  }) => Promise<string>;
  // Shows a file/folder, selected, in the OS file manager. Returns "" on
  // success, or an error message (e.g. it no longer exists on disk).
  showInFileManager: (props: {
    filePath: string;
    folderPath: string;
  }) => Promise<string>;
  getProjectName: (folderPath: string) => Promise<string>;
  getPlugins: (folderPath: string) => Promise<Plugin[]>;
  saveFileContent: (props: SaveFileProps) => Promise<SaveFileResult>;
  createProject: (props: CreateProjectProps) => Promise<string>;
  createFolder: (props: CreateFolderProps) => Promise<string>;
  getListOfPlugins: () => Promise<PluginListType[]>;
  copyPluginData: (props: CopyPluginProps) => Promise<boolean>;
  removePluginData: (props: CopyPluginProps) => Promise<boolean>;
  deleteFile: (props: DeleteFileProps) => Promise<boolean>;
  deleteFolder: (props: DeleteFolderProps) => Promise<boolean>;
  moveProjectNode: (props: MoveProjectNodeProps) => Promise<{ newPath: string }>;
  copyProjectNode: (props: CopyProjectNodeProps) => Promise<{ newPath: string }>;
  renameProjectNode: (
    props: RenameProjectNodeProps
  ) => Promise<{ newPath: string }>;
  renderProduct: (props: RenderProductProps) => Promise<RenderProductResult>;
  searchProject: (props: SearchProjectProps) => Promise<SearchResult[]>;
  getGitInfo: (folderPath: string) => Promise<GitInfo>;
  getFileGitHistory: (
    folderPath: string,
    filePath: string
  ) => Promise<GitCommit[]>;
  getFileAtRevision: (
    folderPath: string,
    filePath: string,
    rev: string
  ) => Promise<string | null>;
  getCommitFiles: (
    folderPath: string,
    hash: string
  ) => Promise<GitCommitFile[]>;
  getCommitLog: (
    folderPath: string,
    skip: number,
    maxCount: number
  ) => Promise<GitCommit[]>;
  // Blames the working-tree file on disk; uncommitted lines get the all-zero
  // hash. `[]` for a non-repo folder or a file missing on disk.
  getFileBlame: (
    folderPath: string,
    filePath: string
  ) => Promise<GitBlameLine[]>;
  // Starts (replacing any previous) a debounced watcher on the project's git
  // dirs for the calling window; changes arrive via `onGitChanged`.
  watchGitRepo: (folderPath: string) => Promise<void>;
  unwatchGitRepo: () => Promise<void>;
  // Integrated terminal (node-pty in main). Sessions belong to the calling
  // window; ids from another window are ignored.
  terminalCreate: (
    cwd: string,
    cols: number,
    rows: number
  ) => Promise<{ id: number; shell: string }>;
  terminalWrite: (id: number, data: string) => Promise<void>;
  terminalResize: (id: number, cols: number, rows: number) => Promise<void>;
  terminalKill: (id: number) => Promise<void>;
  // Foreground process names of this window's terminals that are running
  // something besides the idle shell (every live session on Windows).
  terminalBusy: () => Promise<string[]>;
  // Flow control: the renderer has parsed `chars` more of session `id`'s
  // output (main pauses a pty with too much unacknowledged output).
  terminalAck: (id: number, chars: number) => Promise<void>;
  // Local branches with upstream info (read-only).
  gitListBranches: (folderPath: string) => Promise<GitBranch[]>;
  // Git write operations (./git-write.ts). Paths are project-relative file
  // ids. Expected failures come back as `{ ok: false, kind, message }`; only
  // programmer errors (bad folder/paths) reject. Each caller should
  // `refreshGitInfo()` afterwards.
  gitStageFiles: (folderPath: string, paths: string[]) => Promise<GitWriteResult>;
  gitUnstageFiles: (folderPath: string, paths: string[]) => Promise<GitWriteResult>;
  // Tracked → restored from the index; untracked → DELETED from disk.
  gitDiscardFiles: (folderPath: string, paths: string[]) => Promise<GitWriteResult>;
  gitCommit: (
    folderPath: string,
    message: string,
    options?: GitCommitOptions
  ) => Promise<GitWriteResult>;
  gitFetch: (folderPath: string) => Promise<GitWriteResult>;
  gitPull: (folderPath: string) => Promise<GitWriteResult>;
  gitPush: (folderPath: string) => Promise<GitWriteResult>;
  gitSwitchBranch: (folderPath: string, name: string) => Promise<GitWriteResult>;
  gitCreateBranch: (
    folderPath: string,
    name: string,
    options?: GitCreateBranchOptions
  ) => Promise<GitWriteResult>;
  gitAbortMerge: (folderPath: string) => Promise<GitWriteResult>;
  exportImage: (props: ExportImageProps) => Promise<string>;
  validatePluginFile: (props: {
    filePath: string;
    content: string;
  }) => Promise<ValidationResult>;
  reloadPlugin: (props: ReloadPluginProps) => Promise<Plugin>;
  createPluginFile: (props: CreatePluginFileProps) => Promise<boolean>;
};

// The single runtime source of channel names. Typed against the contract, so a
// method added/removed above (or a typo here) is a compile error.
export const METHOD_CHANNELS: Record<keyof ProjectIpcContract, string> = {
  openFolderDialog: "open-folder-dialog",
  getFolderContents: "get-folder-contents",
  getProjectStructure: "get-project-contents",
  getFileContent: "get-file-contents",
  getOptionalFileContent: "get-optional-file-contents",
  openFileExternally: "open-file-externally",
  showInFileManager: "show-in-file-manager",
  getProjectName: "get-project-name",
  getPlugins: "get-plugins-contents",
  saveFileContent: "save-file-contents",
  createProject: "create-project",
  createFolder: "create-folder",
  getListOfPlugins: "get-list-of-plugins",
  copyPluginData: "copy-plugin-data",
  removePluginData: "remove-plugin-data",
  deleteFile: "delete-file",
  deleteFolder: "delete-folder",
  moveProjectNode: "move-project-node",
  copyProjectNode: "copy-project-node",
  renameProjectNode: "rename-project-node",
  renderProduct: "render-product",
  searchProject: "search-project",
  getGitInfo: "get-git-info",
  getFileGitHistory: "get-file-git-history",
  getFileAtRevision: "get-file-at-revision",
  getCommitFiles: "get-commit-files",
  getCommitLog: "get-commit-log",
  getFileBlame: "get-file-blame",
  watchGitRepo: "watch-git-repo",
  unwatchGitRepo: "unwatch-git-repo",
  terminalCreate: "terminal-create",
  terminalWrite: "terminal-write",
  terminalResize: "terminal-resize",
  terminalKill: "terminal-kill",
  terminalBusy: "terminal-busy",
  terminalAck: "terminal-ack",
  gitListBranches: "git-list-branches",
  gitStageFiles: "git-stage-files",
  gitUnstageFiles: "git-unstage-files",
  gitDiscardFiles: "git-discard-files",
  gitCommit: "git-commit",
  gitFetch: "git-fetch",
  gitPull: "git-pull",
  gitPush: "git-push",
  gitSwitchBranch: "git-switch-branch",
  gitCreateBranch: "git-create-branch",
  gitAbortMerge: "git-abort-merge",
  exportImage: "export-image",
  validatePluginFile: "validate-plugin-file",
  reloadPlugin: "reload-plugin",
  createPluginFile: "create-plugin-file",
};

// ---------------------------------------------------------------------------
// Push events (main -> renderer). Separate from METHOD_CHANNELS: these are
// `webContents.send` / `ipcRenderer.on` channels, not invoke handlers. Each
// maps to an `on<Name>(cb) => unsubscribe` subscriber on `window.project`.
// ---------------------------------------------------------------------------

export type ProjectEventContract = {
  // Fired (debounced) after the open repo's git dir / refs changed.
  onGitChanged: (cb: () => void) => () => void;
  // Batched pty output for terminal session `id`.
  onTerminalData: (cb: (id: number, data: string) => void) => () => void;
  // The shell of session `id` exited (the session is gone). `signal` is the
  // killing signal on Unix (exitCode is then 0), else 0.
  onTerminalExit: (
    cb: (id: number, exitCode: number, signal: number) => void
  ) => () => void;
};

export const EVENT_CHANNELS: Record<keyof ProjectEventContract, string> = {
  onGitChanged: "git-changed",
  onTerminalData: "terminal-data",
  onTerminalExit: "terminal-exit",
};

/** The full `window.project` surface: invoke methods + event subscribers. */
export type ProjectApi = ProjectIpcContract & ProjectEventContract;
