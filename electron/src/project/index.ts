import { ipcMain, type WebContents } from "electron";
import { watchGitRepo, unwatchGitRepo } from "./git-watcher";
import {
  terminalCreate,
  terminalWrite,
  terminalResize,
  terminalKill,
  terminalBusy,
  terminalAck,
} from "./terminal";
import {
  createFolder,
  deleteFile,
  deleteFolder,
  exportImageFile,
  moveProjectNode,
  copyProjectNode,
  renameProjectNode,
  openFolderDialog,
  openFileExternally,
  showInFileManager,
  readFileData,
  readOptionalFileData,
  readFolderContents,
  readProjectData,
  readProjectName,
  saveFileContent,
} from "./project";
import { createNewProject } from "./createProject";
import { getPlugins, loadPlugin } from "./plugins";
import scanPlugins, {
  copyPluginData,
  removePluginData,
} from "./plugin-definitions";
import { renderProduct } from "./products";
import { searchProject } from "./search";
import {
  getGitInfo,
  getFileGitHistory,
  getFileAtRevision,
  getCommitFiles,
  getCommitLog,
  getFileBlame,
  listBranches,
} from "./git";
import {
  stageFiles,
  unstageFiles,
  discardFiles,
  commit,
  fetch as gitFetch,
  pull,
  push,
  switchBranch,
  createBranch,
  abortMerge,
} from "./git-write";
import { validatePluginFile } from "./plugin-validator";
import path from "node:path";
import fs from "node:fs";
import { METHOD_CHANNELS, type ProjectIpcContract } from "./ipc-contract";

// The IPC contract is the single source of truth (./ipc-contract.ts). Re-export
// its domain + request/response types so existing imports from
// "electron/src/project" (renderer + sibling main modules) keep resolving here.
export type {
  ProjectStructure,
  ProductDefinition,
  Plugin,
  SaveFileProps,
  SaveFileResult,
  CreateProjectProps,
  CreateFolderProps,
  CopyPluginProps,
  DeleteFileProps,
  DeleteFolderProps,
  MoveProjectNodeProps,
  CopyProjectNodeProps,
  RenameProjectNodeProps,
  ProjectIpcContract,
} from "./ipc-contract";
export type { RenderProductProps, RenderProductResult } from "./products";
export type { SearchProjectProps, SearchResult, SearchOptions } from "./search";
export type {
  GitInfo,
  GitCommit,
  GitRemote,
  GitCommitFile,
  GitCommitFileStatus,
  GitBlameLine,
  GitBranch,
} from "./git";
export type {
  GitWriteResult,
  GitWriteErrorKind,
  GitCommitOptions,
  GitCreateBranchOptions,
} from "./git-write";
export type { ExportImageProps } from "./project";
export type { ValidationResult, ReloadPluginProps, CreatePluginFileProps } from "./plugin-validator";

// One handler per contract method, checked against `ProjectIpcContract`: a
// signature that drifts from the contract is a compile error, and the object
// literal being typed as the full map forces exactly one entry per method (the
// completeness check the loop below cannot provide at runtime). Handlers may
// return either the value or a promise of it (ipcMain.handle awaits both).
// The watcher and terminal methods need the calling webContents, so they are
// registered separately (see `senderHandlers`) and excluded here.
type SenderMethod =
  | "watchGitRepo"
  | "unwatchGitRepo"
  | "terminalCreate"
  | "terminalWrite"
  | "terminalResize"
  | "terminalKill"
  | "terminalBusy"
  | "terminalAck";
type HandlerMap = {
  [K in Exclude<keyof ProjectIpcContract, SenderMethod>]: (
    ...args: Parameters<ProjectIpcContract[K]>
  ) => Awaited<ReturnType<ProjectIpcContract[K]>> | ReturnType<ProjectIpcContract[K]>;
};

const handlers: HandlerMap = {
  getFolderContents: (folderPath) => readFolderContents(folderPath),
  openFolderDialog: () => openFolderDialog(),
  getProjectStructure: (folderPath) => readProjectData(folderPath),
  getFileContent: (props) => readFileData(props),
  getOptionalFileContent: (props) => readOptionalFileData(props),
  openFileExternally: (props) => openFileExternally(props),
  showInFileManager: (props) => showInFileManager(props),
  getProjectName: (filePath) => readProjectName(filePath),
  getPlugins: (folderPath) => getPlugins(folderPath),
  saveFileContent: (props) => saveFileContent(props),
  createProject: (props) => createNewProject(props.folderPath, props.projectName),
  createFolder: (props) => createFolder(props.projectPath, props.relativeFolderPath),
  getListOfPlugins: () => scanPlugins(),
  copyPluginData: (props) => copyPluginData(props.destinationFolderPath, props.uuid),
  removePluginData: (props) => removePluginData(props.destinationFolderPath, props.uuid),
  deleteFile: (props) => deleteFile(props),
  deleteFolder: (props) => deleteFolder(props),
  moveProjectNode: (props) => moveProjectNode(props),
  copyProjectNode: (props) => copyProjectNode(props),
  renameProjectNode: (props) => renameProjectNode(props),
  renderProduct: (props) => renderProduct(props),
  searchProject: (props) => searchProject(props),
  getGitInfo: (folderPath) => getGitInfo(folderPath),
  getFileGitHistory: (folderPath, filePath) =>
    getFileGitHistory(folderPath, filePath),
  getFileAtRevision: (folderPath, filePath, rev) =>
    getFileAtRevision(folderPath, filePath, rev),
  getCommitFiles: (folderPath, hash) => getCommitFiles(folderPath, hash),
  getCommitLog: (folderPath, skip, maxCount) =>
    getCommitLog(folderPath, skip, maxCount),
  getFileBlame: (folderPath, filePath) => getFileBlame(folderPath, filePath),
  gitListBranches: (folderPath) => listBranches(folderPath),
  gitStageFiles: (folderPath, paths) => stageFiles(folderPath, paths),
  gitUnstageFiles: (folderPath, paths) => unstageFiles(folderPath, paths),
  gitDiscardFiles: (folderPath, paths) => discardFiles(folderPath, paths),
  gitCommit: (folderPath, message, options) => commit(folderPath, message, options),
  gitFetch: (folderPath) => gitFetch(folderPath),
  gitPull: (folderPath) => pull(folderPath),
  gitPush: (folderPath) => push(folderPath),
  gitSwitchBranch: (folderPath, name) => switchBranch(folderPath, name),
  gitCreateBranch: (folderPath, name, options) =>
    createBranch(folderPath, name, options),
  gitAbortMerge: (folderPath) => abortMerge(folderPath),
  exportImage: (props) => exportImageFile(props),
  validatePluginFile: (props) => validatePluginFile(props.filePath, props.content),
  reloadPlugin: async (props) => {
    const configPath = path.join(props.folderPath, props.pluginDir, "config.yaml");
    return await loadPlugin(configPath);
  },
  createPluginFile: async (props) => {
    const fullPath = path.join(props.folderPath, props.filePath);
    await fs.promises.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.promises.writeFile(fullPath, props.content, "utf-8");
    return true;
  },
};

const senderHandlers: {
  [K in SenderMethod]: (
    sender: WebContents,
    ...args: Parameters<ProjectIpcContract[K]>
  ) => ReturnType<ProjectIpcContract[K]>;
} = {
  watchGitRepo: (sender, folderPath) => watchGitRepo(sender, folderPath),
  unwatchGitRepo: async (sender) => unwatchGitRepo(sender),
  terminalCreate: (sender, cwd, cols, rows) => terminalCreate(sender, cwd, cols, rows),
  terminalWrite: async (sender, id, data) => terminalWrite(sender, id, data),
  terminalResize: async (sender, id, cols, rows) => terminalResize(sender, id, cols, rows),
  terminalKill: async (sender, id) => terminalKill(sender, id),
  terminalBusy: (sender) => terminalBusy(sender),
  terminalAck: async (sender, id, chars) => terminalAck(sender, id, chars),
};

export default function setupIPCMain() {
  (Object.keys(handlers) as (keyof typeof handlers)[]).forEach((method) => {
    const handler = handlers[method] as (...args: unknown[]) => unknown;
    ipcMain.handle(METHOD_CHANNELS[method], (_event, ...args) => handler(...args));
  });
  (Object.keys(senderHandlers) as SenderMethod[]).forEach((method) => {
    const handler = senderHandlers[method] as (
      sender: WebContents,
      ...args: unknown[]
    ) => unknown;
    ipcMain.handle(METHOD_CHANNELS[method], (event, ...args) =>
      handler(event.sender, ...args)
    );
  });
}
