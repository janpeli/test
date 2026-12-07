import { store } from "@/app/store";
import {
  setGitInfo,
  setGitLoading,
  setGitError,
  clearGitInfo as clearGitInfoAction,
} from "./git-api.slice";
import { addErrorMessage } from "../GUI-api/status-panel-api";

let burst: Promise<void> | null = null;
let pending = false;

/**
 * Re-reads git information for the currently open project folder and pushes it
 * into the `gitAPI` slice. A no-op (clears state) when no project is open.
 * Called on project open, on the Repo panel mounting, from its refresh button,
 * after app actions, and by the `.git` watcher / window focus.
 *
 * Coalesced: at most one read is in flight plus one pending re-run, so bursts
 * of calls cost <= 2 IPC round-trips. Every caller's promise resolves when the
 * burst it joined has finished — including the re-run its call requested — so
 * `await refreshGitInfo()` guarantees the slice reflects a read started after
 * the call.
 */
export const refreshGitInfo = (): Promise<void> => {
  if (burst) {
    pending = true;
    return burst;
  }
  burst = (async () => {
    try {
      do {
        pending = false;
        await readGitInfoOnce();
      } while (pending);
    } finally {
      burst = null;
    }
  })();
  return burst;
};

const readGitInfoOnce = async () => {
  const folderPath = store.getState().projectAPI.folderPath;
  if (!folderPath) {
    clearGitInfo();
    return;
  }

  try {
    store.dispatch(setGitLoading(true));
    const info = await window.project.getGitInfo(folderPath);
    // Drop a stale response: if the open project changed while we were
    // awaiting, this result is for the previous folder and must not overwrite
    // the current one.
    if (store.getState().projectAPI.folderPath !== folderPath) return;
    store.dispatch(setGitInfo(info));
  } catch (error) {
    if (store.getState().projectAPI.folderPath !== folderPath) return;
    const message = (error as Error).message;
    store.dispatch(setGitError(message));
    addErrorMessage(`Failed to read git information: ${message}`, "error");
  }
};

/**
 * Clears git state — used when the project is closed.
 */
export const clearGitInfo = () => {
  store.dispatch(clearGitInfoAction());
};
