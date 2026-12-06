/**
 * Pure helpers for the HISTORY pane (git-history-editor.tsx): which revisions
 * and paths each side of the diff reads, when the pinned "Uncommitted changes"
 * entry is shown, the default selection, and the minimal in-place edit used to
 * keep the live working-tree model current per keystroke.
 *
 * Dependency-free (no app/monaco imports) — see git-history.core.test.ts.
 */

/** Selection value of the pinned working-tree ("Uncommitted changes") entry. */
export const WORKTREE = "WORKTREE" as const;

/** `"WORKTREE"` or a commit hash. */
export type HistorySelection = typeof WORKTREE | string;

/** One side of a commit diff: the file at `path` as of revision `rev`. */
export interface RevisionSide {
  rev: string;
  path: string;
}

/** The subset of GitCommit the diff sides depend on. */
export interface CommitPaths {
  path?: string;
  oldPath?: string;
}

/**
 * Revisions/paths for the diff a commit introduced to the file. The original
 * side is the parent revision (`<hash>^`) at the path before a rename in this
 * commit; the modified side is the commit itself at the path it had then.
 * `commit` is undefined for a hash not in the loaded history (e.g. requested
 * via openFileHistory) — both sides then fall back to the current file id.
 */
export function commitDiffSides(
  hash: string,
  commit: CommitPaths | undefined,
  fileId: string
): { original: RevisionSide; modified: RevisionSide } {
  const modifiedPath = commit?.path ?? fileId;
  return {
    original: { rev: `${hash}^`, path: commit?.oldPath ?? modifiedPath },
    modified: { rev: hash, path: modifiedPath },
  };
}

/**
 * True when the live content differs from the committed (HEAD) version — or
 * the file is not in HEAD at all (untracked / new; `headContent === null`).
 * `headContent === undefined` means "not loaded yet" → false.
 */
export function hasWorktreeChanges(
  headContent: string | null | undefined,
  liveContent: string
): boolean {
  if (headContent === undefined) return false;
  if (headContent === null) return true;
  return headContent !== liveContent;
}

/**
 * Whether to show the pinned working-tree entry. Only inside a repository; it
 * stays visible while selected even when the changes were reverted, so the
 * selection does not jump away under the user while typing.
 */
export function shouldShowWorktree(opts: {
  isRepo: boolean;
  hasChanges: boolean;
  selected: boolean;
}): boolean {
  return opts.isRepo && (opts.hasChanges || opts.selected);
}

/**
 * Default selection once history and HEAD are loaded: the working-tree entry
 * when it has changes, else the newest commit, else nothing.
 */
export function defaultSelection(
  hasChanges: boolean,
  isRepo: boolean,
  commits: readonly { hash: string }[]
): HistorySelection | undefined {
  if (isRepo && hasChanges) return WORKTREE;
  return commits[0]?.hash;
}

/**
 * Decides, after the history/HEAD were re-read (save, commit, checkout, …),
 * whether the current selection survives. Returns false when it should be
 * reset to the default:
 * - a hash that was in the previous list but vanished (amend / reset / branch
 *   switch). A hash that never was in a list (requested explicitly via
 *   openFileHistory) is kept — it is still diffable.
 * - WORKTREE when HEAD moved and the working tree now matches it (the changes
 *   were just committed), so the user sees the new commit instead of an empty
 *   diff.
 * `prev` is undefined when nothing was loaded for this file before.
 */
export function keepSelectionAfterReload(opts: {
  selection: HistorySelection;
  prev: { commits: readonly { hash: string }[]; head: string | null | undefined } | undefined;
  next: { commits: readonly { hash: string }[]; head: string | null | undefined };
  liveContent: string;
}): boolean {
  const { selection, prev, next, liveContent } = opts;
  if (!prev) return true;
  if (selection === WORKTREE) {
    const headMoved = prev.head !== next.head;
    return !(headMoved && !hasWorktreeChanges(next.head, liveContent));
  }
  const wasListed = prev.commits.some((c) => c.hash === selection);
  const isListed = next.commits.some((c) => c.hash === selection);
  return !wasListed || isListed;
}

/** Replace `[start, end)` of the old text with `text` (UTF-16 offsets). */
export interface TextReplace {
  start: number;
  end: number;
  text: string;
}

const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLowSurrogate = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/**
 * Smallest single replacement turning `oldText` into `newText` (common prefix
 * and suffix kept), or null when equal. Used to update a Monaco model in place
 * instead of `setValue`, so the diff view keeps its scroll position. Never
 * splits a surrogate pair or a CRLF sequence.
 */
export function minimalReplace(
  oldText: string,
  newText: string
): TextReplace | null {
  if (oldText === newText) return null;
  const maxPrefix = Math.min(oldText.length, newText.length);
  let prefix = 0;
  while (
    prefix < maxPrefix &&
    oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)
  ) {
    prefix++;
  }
  // Don't end the kept prefix between the halves of a pair.
  while (
    prefix > 0 &&
    (isHighSurrogate(oldText.charCodeAt(prefix - 1)) ||
      oldText.charCodeAt(prefix - 1) === 13 /* \r */)
  ) {
    prefix--;
  }

  const maxSuffix = Math.min(oldText.length, newText.length) - prefix;
  let suffix = 0;
  while (
    suffix < maxSuffix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) ===
      newText.charCodeAt(newText.length - 1 - suffix)
  ) {
    suffix++;
  }
  // Don't start the kept suffix between the halves of a pair.
  while (
    suffix > 0 &&
    (isLowSurrogate(oldText.charCodeAt(oldText.length - suffix)) ||
      oldText.charCodeAt(oldText.length - suffix) === 10) /* \n */
  ) {
    suffix--;
  }

  return {
    start: prefix,
    end: oldText.length - suffix,
    text: newText.slice(prefix, newText.length - suffix),
  };
}

/** Applies a TextReplace to a string (the reference semantics for tests). */
export function applyReplace(text: string, r: TextReplace): string {
  return text.slice(0, r.start) + r.text + text.slice(r.end);
}

const SIDE_BY_SIDE_KEY = "git-history-diff-side-by-side";

/** Reads the persisted side-by-side preference (default: side-by-side). */
export function readSideBySide(
  storage: Pick<Storage, "getItem"> | undefined
): boolean {
  try {
    return storage?.getItem(SIDE_BY_SIDE_KEY) !== "false";
  } catch {
    return true;
  }
}

/** Persists the side-by-side preference; storage failures are ignored. */
export function writeSideBySide(
  storage: Pick<Storage, "setItem"> | undefined,
  sideBySide: boolean
): void {
  try {
    storage?.setItem(SIDE_BY_SIDE_KEY, String(sideBySide));
  } catch {
    // Storage unavailable/full: the toggle still works for this session.
  }
}
