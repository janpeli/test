import { store } from "@/app/store";
import type { GitInfo } from "electron/src/project";
import {
  setBlameEnabled,
  setBlameError,
  setBlameLines,
  setBlameLoading,
} from "./blame-api.slice";

// Per-file request counter: only the newest request's response is applied.
const requestSeq = new Map<string, number>();
// The git snapshot (gitAPI.info object identity) each file's blame was last
// requested for, so re-renders/tab switches don't refetch without a change.
const requestedFor = new Map<string, GitInfo | null>();

/** Turns Blame on/off for a file. Turning it on fetches immediately. */
export const toggleBlame = (fileId: string) => {
  const enabled = store.getState().blameAPI.files[fileId]?.enabled === true;
  store.dispatch(setBlameEnabled({ fileId, enabled: !enabled }));
  requestedFor.delete(fileId);
  if (enabled) {
    // Invalidate any in-flight response.
    requestSeq.set(fileId, (requestSeq.get(fileId) ?? 0) + 1);
  } else {
    void refreshBlame(fileId);
  }
};

/**
 * Refetches blame when it is on for `fileId` and git state changed since the
 * last request. Every save and every `.git` change replaces `gitAPI.info` (see
 * refreshGitInfo), so keying on its identity covers "refetch on save and git
 * changes" with a single trigger.
 */
export const ensureBlameFresh = (fileId: string) => {
  const state = store.getState();
  if (state.blameAPI.files[fileId]?.enabled !== true) return;
  const info = state.gitAPI.info;
  if (requestedFor.has(fileId) && requestedFor.get(fileId) === info) return;
  void refreshBlame(fileId);
};

/**
 * Fetches blame for `fileId` (the file on disk) into the `blameAPI` slice.
 * Race-guarded: a response is dropped when a newer request for the file was
 * started, Blame was turned off, or the open project changed meanwhile.
 */
export const refreshBlame = async (fileId: string): Promise<void> => {
  const state = store.getState();
  const folderPath = state.projectAPI.folderPath;
  if (!folderPath || state.blameAPI.files[fileId]?.enabled !== true) return;

  const seq = (requestSeq.get(fileId) ?? 0) + 1;
  requestSeq.set(fileId, seq);
  requestedFor.set(fileId, state.gitAPI.info);
  store.dispatch(setBlameLoading(fileId));

  const isCurrent = () => {
    const s = store.getState();
    return (
      requestSeq.get(fileId) === seq &&
      s.projectAPI.folderPath === folderPath &&
      s.blameAPI.files[fileId]?.enabled === true
    );
  };

  try {
    const lines = await window.project.getFileBlame(folderPath, fileId);
    if (!isCurrent()) return;
    store.dispatch(setBlameLines({ fileId, lines }));
  } catch (error) {
    if (!isCurrent()) return;
    // Allow a retry on the next git change.
    requestedFor.delete(fileId);
    store.dispatch(
      setBlameError({ fileId, error: (error as Error).message ?? String(error) })
    );
  }
};
