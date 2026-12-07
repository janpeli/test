// Enablement rules for the Repo panel's sync / branch controls. Pure, no app
// imports (structural subset of GitInfo) — tested in sync-actions.core.test.ts.

export interface SyncInfo {
  branch: string | null;
  tracking: string | null;
  ahead: number;
  behind: number;
  remotes: readonly { name: string }[];
  // HEAD resolves (repo-wide; the project-scoped commit list can be empty in a
  // subfolder project even when the repo has commits).
  hasCommits: boolean;
  mergeInProgress: boolean;
  upstreamGone: boolean;
}

export interface Enablement {
  enabled: boolean;
  // Tooltip: what the action does when enabled, why not when disabled.
  title: string;
}

export interface SyncEnablement {
  fetch: Enablement;
  pull: Enablement;
  push: Enablement;
  switchBranch: Enablement;
  createBranch: Enablement;
}

const on = (title: string): Enablement => ({ enabled: true, title });
const off = (title: string): Enablement => ({ enabled: false, title });

/**
 * Which sync / branch actions are available. `busy` = a git op is running
 * (one at a time). Pull/Push go by the ahead/behind counts as of the last
 * fetch, so "nothing behind" may be stale until Fetch runs.
 */
export function syncEnablement(info: SyncInfo, busy: boolean): SyncEnablement {
  const BUSY = "Another git operation is running";
  const hasRemote = info.remotes.length > 0;
  const detached = info.branch === null;
  const unborn = !info.hasCommits;

  // Mirrors main's pickRemote: the upstream's remote, else the only remote,
  // else "origin" — otherwise main has no remote to fetch from.
  const ambiguousRemote =
    !info.tracking &&
    info.remotes.length > 1 &&
    !info.remotes.some((r) => r.name === "origin");

  const fetch = busy
    ? off(BUSY)
    : !hasRemote
      ? off("No remote configured")
      : ambiguousRemote
        ? off("The branch has no upstream and there are several remotes (none named origin) — set the upstream with git first")
        : on("Fetch from the remote (updates ahead/behind)");

  let pull: Enablement;
  if (busy) pull = off(BUSY);
  else if (info.mergeInProgress) pull = off("Finish or abort the merge first");
  else if (detached) pull = off("Detached HEAD — switch to a branch first");
  else if (!info.tracking) pull = off("The branch has no upstream to pull from");
  else if (info.upstreamGone) pull = off(`Upstream ${info.tracking} is gone on the remote`);
  else if (info.behind === 0) pull = off("Nothing to pull (as of the last fetch)");
  else pull = on(`Pull ${info.behind} commit${info.behind === 1 ? "" : "s"} from ${info.tracking}`);

  let push: Enablement;
  if (busy) push = off(BUSY);
  else if (info.mergeInProgress) push = off("Finish or abort the merge first");
  else if (detached) push = off("Detached HEAD — switch to a branch first");
  else if (!hasRemote) push = off("No remote configured");
  else if (unborn) push = off("No commits to push yet");
  else if (info.upstreamGone) push = on("Push the branch and set its upstream");
  else if (!info.tracking && info.remotes.length > 1)
    // Main's planPush refuses this: it can't pick the remote to track.
    push = off("The branch has no upstream and there are several remotes — set the upstream with git first");
  else if (!info.tracking) push = on("Push the branch and set its upstream");
  else if (info.behind > 0) push = off("The branch is behind its upstream — pull first");
  else if (info.ahead === 0) push = off("Nothing to push");
  else push = on(`Push ${info.ahead} commit${info.ahead === 1 ? "" : "s"} to ${info.tracking}`);

  const switchBranch = busy
    ? off(BUSY)
    : info.mergeInProgress
      ? off("Finish or abort the merge first")
      : on("Switch branch");

  const createBranch = busy
    ? off(BUSY)
    : info.mergeInProgress
      ? // git refuses to switch while merging; plain creation works (the
        // dialog disables "Switch to it").
        unborn
        ? off("Finish or abort the merge first")
        : on("Create a new branch at the current commit (switching is not possible during a merge)")
      : unborn
      ? // Main supports only create-and-switch here (no commit to point at);
        // the dialog forces "Switch to it".
        on("Start a new branch (no commits yet — you will switch to it)")
      : on("Create a new branch at the current commit");

  return { fetch, pull, push, switchBranch, createBranch };
}
