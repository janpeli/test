/** Pure helpers for the Changes section (staging/commit enablement, group
 * actions -> paths). Dependency-free. */

export type ChangeGroupKey =
  "conflicted" | "staged" | "modified" | "deleted" | "not_added";

export type RowAction = "stage" | "unstage" | "discard" | "resolve";

/** Row actions offered per status group. */
export function rowActionsFor(group: ChangeGroupKey): RowAction[] {
  switch (group) {
    case "conflicted":
      return ["resolve"];
    case "staged":
      return ["unstage"];
    case "modified":
    case "deleted":
    case "not_added":
      return ["stage", "discard"];
  }
}

/** Group-header actions: same as rows, except conflicted has none in bulk
 * (each file must be checked for markers individually). */
export function groupActionsFor(group: ChangeGroupKey): RowAction[] {
  return group === "conflicted" ? [] : rowActionsFor(group);
}

/**
 * The subset of `paths` a discard actually changes: untracked files (deleted)
 * and tracked files with unstaged working-tree changes (restored from the
 * index). A fully staged change ("M ", "D ") is left out — restoring it from
 * the index is a no-op, and for a staged deletion git rejects the pathspec,
 * failing the whole batch.
 */
export function discardablePaths(
  paths: readonly string[],
  unstaged: ReadonlySet<string>,
  untracked: ReadonlySet<string>,
): string[] {
  return paths.filter((p) => unstaged.has(p) || untracked.has(p));
}

/**
 * The subset of `paths` a stage actually changes — the same set as
 * `discardablePaths`: untracked files and tracked files with unstaged
 * working-tree changes. A deletion that is already staged ("D ", e.g. after
 * `git rm`) still appears in the Deleted group, but `git add --all -- <path>`
 * rejects its pathspec and fails the whole batch.
 */
export const stageablePaths = discardablePaths;

/** Paths an action should run on: stage/discard are filtered (see above),
 * unstage/resolve take the paths as given. */
export function actionPaths(
  action: RowAction,
  paths: readonly string[],
  unstaged: ReadonlySet<string>,
  untracked: ReadonlySet<string>,
): string[] {
  if (action === "stage") return stageablePaths(paths, unstaged, untracked);
  if (action === "discard") return discardablePaths(paths, unstaged, untracked);
  return [...paths];
}

export interface CommitState {
  message: string;
  stagedCount: number;
  /** modified + deleted (tracked, unstaged) */
  trackedUnstagedCount: number;
  conflictedCount: number;
  busy: boolean;
  /** A merge is in progress (MERGE_HEAD): it can be concluded even when the
   * merge result equals HEAD and nothing is staged. */
  mergeInProgress?: boolean;
  /** Open editors with unsaved edits to *tracked* files — committing offers
   * to save them first ("Commit all" only picks up tracked files, so dirty
   * untracked/new files can't make a commit possible). */
  dirtyEditorCount?: number;
}

export interface CommitEnablement {
  /** "Commit" commits the index; "Commit all" stages tracked files first. */
  mode: "staged" | "all";
  label: "Commit" | "Commit all";
  disabled: boolean;
  /** Why it is disabled, for a tooltip; null when enabled. */
  reason: string | null;
  /** The only changes are unsaved editor edits: committing without saving
   * first would fail with "nothing to commit". */
  saveRequired: boolean;
}

export function commitEnablement(s: CommitState): CommitEnablement {
  const dirty = (s.dirtyEditorCount ?? 0) > 0;
  const mode: CommitEnablement["mode"] =
    s.stagedCount > 0
      ? "staged"
      : s.trackedUnstagedCount > 0 || dirty
        ? "all"
        : s.mergeInProgress
          ? "staged"
          : "all";
  const label = mode === "staged" ? "Commit" : "Commit all";
  let reason: string | null = null;
  if (s.busy) reason = "Working...";
  else if (s.message.trim() === "") reason = "Enter a commit message";
  else if (s.conflictedCount > 0) reason = "Resolve conflicted files first";
  else if (
    s.stagedCount === 0 &&
    s.trackedUnstagedCount === 0 &&
    !dirty &&
    !s.mergeInProgress
  )
    reason = "Nothing to commit";
  const saveRequired =
    dirty &&
    s.stagedCount === 0 &&
    s.trackedUnstagedCount === 0 &&
    !s.mergeInProgress;
  return { mode, label, disabled: reason !== null, reason, saveRequired };
}

/** Unique, ordered paths from one or more lists. */
export function uniquePaths(...lists: string[][]): string[] {
  return [...new Set(lists.flat())];
}

/** Discard confirmation text pieces. */
export function discardSummary(
  paths: string[],
  untracked: ReadonlySet<string>,
): { deleted: string[]; restored: string[] } {
  const deleted = paths.filter((p) => untracked.has(p));
  const restored = paths.filter((p) => !untracked.has(p));
  return { deleted, restored };
}

/**
 * Paths to unstage, with each staged rename's old path added: restoring only
 * the new path would leave the old path's deletion staged (`R ` → `D ` + `??`).
 */
export function withRenameSources(
  paths: readonly string[],
  renames: Readonly<Record<string, string>>,
): string[] {
  const out = new Set(paths);
  for (const p of paths) {
    const from = renames[p];
    if (from) out.add(from);
  }
  return [...out];
}
