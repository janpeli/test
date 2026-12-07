import { useSyncExternalStore } from "react";
import { store } from "@/app/store";
import { refreshProjectStructure } from "@/API/project-api/project-tree";
import { reloadOpenFilesFromDisk } from "@/API/editor-api/reload-open-files";
import { addErrorMessage, addOutputMessage } from "../GUI-api/status-panel-api";
import { refreshGitInfo } from "./git-api";
import type { GitWriteErrorKind, GitWriteResult } from "electron/src/project";

// Imperative wrappers for the sync / branch write ops (fetch, pull, push,
// switch / create branch, abort merge). Each one: reads the project folder
// from the store, runs the IPC call, reports to the status panel, refreshes
// git info — and, for ops that rewrite the working tree (pull, switch, abort),
// reloads open editors and the project tree. Staging / commit live in
// git-write-api.ts (Task J).

export type SyncOp = "fetch" | "pull" | "push" | "switch" | "create" | "abort";

export interface SyncState {
  // The op currently running (one at a time), or null.
  busy: SyncOp | null;
  // The last failure, shown inline in the Repo panel until the next op.
  lastError: { op: SyncOp; kind: GitWriteErrorKind; message: string } | null;
}

let state: SyncState = { busy: null, lastError: null };
const listeners = new Set<() => void>();

const setState = (next: Partial<SyncState>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** React hook: the current sync op and last failure. */
export const useGitSyncState = (): SyncState =>
  useSyncExternalStore(subscribe, () => state);

/** Clears the inline error (dismiss button). */
export const clearGitSyncError = () => setState({ lastError: null });

const LABELS: Record<SyncOp, string> = {
  fetch: "Fetch",
  pull: "Pull",
  push: "Push",
  switch: "Switch branch",
  create: "Create branch",
  abort: "Abort merge",
};

/** Short, actionable hint appended to auth / network failures. */
export const hintForKind = (kind: GitWriteErrorKind): string | undefined => {
  if (kind === "auth")
    return "The app never asks for passwords: configure a git credential helper for HTTPS remotes, or load your key into the SSH agent (ssh-add) for SSH remotes, then retry.";
  if (kind === "network")
    return "Check your network connection and the remote URL. For SSH remotes make sure the SSH agent is running and has your key loaded.";
  return undefined;
};

/**
 * Open editors with unsaved changes to files that exist on disk, as
 * `{ id, name }`. New, never-saved files are excluded: git cannot overwrite
 * them, so they must not block pull / switch / abort.
 */
export const dirtyEditorFiles = (): { id: string; name: string }[] =>
  store
    .getState()
    .editorAPI.editors.flatMap((ed) => ed.editedFiles)
    .filter((f) => f.isDirty && !f.isNew)
    .map((f) => ({ id: f.id, name: f.name }));

// Ops that rewrite the working tree and therefore refuse to run over
// unsaved editors (the UI prompts to save first; this is the safety net).
const TOUCHES_WORKTREE: ReadonlySet<SyncOp> = new Set(["pull", "switch", "abort"]);

async function run(
  op: SyncOp,
  call: (folderPath: string) => Promise<GitWriteResult>
): Promise<GitWriteResult> {
  const label = LABELS[op];
  if (state.busy) {
    return { ok: false, kind: "error", message: `Another git operation (${LABELS[state.busy]}) is running.` };
  }
  const folderPath = store.getState().projectAPI.folderPath;
  if (!folderPath) return { ok: false, kind: "error", message: "No project is open." };
  if (TOUCHES_WORKTREE.has(op) && dirtyEditorFiles().length > 0) {
    const message = "There are unsaved changes in open editors. Save or close them first.";
    addErrorMessage(`${label} refused: ${message}`, "warning");
    setState({ lastError: { op, kind: "dirty", message } });
    return { ok: false, kind: "dirty", message };
  }

  setState({ busy: op, lastError: null });
  let result: GitWriteResult;
  try {
    try {
      result = await call(folderPath);
    } catch (error) {
      result = { ok: false, kind: "error", message: (error as Error).message };
    }
    // The project changed while git ran: don't report / reload into it.
    if (store.getState().projectAPI.folderPath !== folderPath) return result;

    if (result.ok) {
      addOutputMessage(result.summary ? `${label}: ${result.summary}` : `${label} done.`);
    } else if (result.kind === "nothing") {
      addOutputMessage(`${label}: ${result.message}`);
    } else {
      const hint = hintForKind(result.kind);
      addErrorMessage(
        `${label} failed: ${result.message}${hint ? `\n${hint}` : ""}`,
        result.kind === "dirty" || result.kind === "rejected" ? "warning" : "error"
      );
      setState({ lastError: { op, kind: result.kind, message: result.message } });
    }

    // Even a failed pull / abort may have rewritten files (a conflicting merge
    // writes markers), so reload unconditionally — it only touches clean files
    // whose disk content actually changed. Reload before the tree refresh so
    // vanished files are closed with a status message, but after a git info
    // refresh: the reload decides "conflicted → show SOURCE" for non-object
    // files from `gitAPI.info.conflicted`, which must already list the new
    // conflicts.
    if (TOUCHES_WORKTREE.has(op)) {
      await refreshGitInfo();
      await reloadOpenFilesFromDisk();
      await refreshProjectStructure(); // also refreshes git info
    } else {
      await refreshGitInfo();
    }
    return result;
  } finally {
    setState({ busy: null });
  }
}

export const gitFetchProject = () => run("fetch", (f) => window.project.gitFetch(f));

export const gitPullProject = () => run("pull", (f) => window.project.gitPull(f));

export const gitPushProject = () => run("push", (f) => window.project.gitPush(f));

export const gitSwitchToBranch = (name: string) =>
  run("switch", (f) => window.project.gitSwitchBranch(f, name));

/**
 * Creates a branch at HEAD, optionally switching to it. Switching to a branch
 * just created from HEAD never changes files, so this skips the dirty-editor
 * guard and the reload.
 */
export const gitCreateNewBranch = (name: string, switchTo: boolean) =>
  run("create", (f) => window.project.gitCreateBranch(f, name, { switch: switchTo }));

export const gitAbortMergeInProgress = () =>
  run("abort", (f) => window.project.gitAbortMerge(f));
