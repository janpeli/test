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
/** COMPARE keeps its own preference so it never changes HISTORY's. */
export const COMPARE_SIDE_BY_SIDE_KEY = "compare-diff-side-by-side";

/** Reads the persisted side-by-side preference (default: side-by-side). */
export function readSideBySide(
  storage: Pick<Storage, "getItem"> | undefined,
  key: string = SIDE_BY_SIDE_KEY
): boolean {
  try {
    return storage?.getItem(key) !== "false";
  } catch {
    return true;
  }
}

/** Persists the side-by-side preference; storage failures are ignored. */
export function writeSideBySide(
  storage: Pick<Storage, "setItem"> | undefined,
  sideBySide: boolean,
  key: string = SIDE_BY_SIDE_KEY
): void {
  try {
    storage?.setItem(key, String(sideBySide));
  } catch {
    // Storage unavailable/full: the toggle still works for this session.
  }
}

// --- View modes (Text / Fields / Preview) ------------------------------------

/**
 * How the selected revision is shown. Extend this union (and
 * HISTORY_VIEW_MODES) to add a mode; persistence and fallback are generic.
 */
export type HistoryViewMode = "text" | "fields" | "preview";

/** All modes in switch order; the first one is the always-available default. */
export const HISTORY_VIEW_MODES: readonly HistoryViewMode[] = [
  "text",
  "fields",
  "preview",
];

const VIEW_MODE_KEY = "git-history-view-mode";

const isViewMode = (v: unknown): v is HistoryViewMode =>
  typeof v === "string" && (HISTORY_VIEW_MODES as readonly string[]).includes(v);

/** Reads the persisted view mode (default: the first mode, "text"). */
export function readHistoryView(
  storage: Pick<Storage, "getItem"> | undefined
): HistoryViewMode {
  try {
    const v = storage?.getItem(VIEW_MODE_KEY);
    return isViewMode(v) ? v : HISTORY_VIEW_MODES[0];
  } catch {
    return HISTORY_VIEW_MODES[0];
  }
}

/** Persists the view mode; storage failures are ignored. */
export function writeHistoryView(
  storage: Pick<Storage, "setItem"> | undefined,
  mode: HistoryViewMode
): void {
  try {
    storage?.setItem(VIEW_MODE_KEY, mode);
  } catch {
    // Storage unavailable/full: the switch still works for this session.
  }
}

/** Availability of one mode for the current file/selection. */
export interface HistoryViewAvailability {
  /** The file type supports the mode at all (otherwise the switch disables it). */
  supported: boolean;
  /**
   * Why the mode can't be shown for the current selection although supported
   * (e.g. a side doesn't parse). Undefined = usable.
   */
  unavailableReason?: string;
}

/**
 * The mode actually shown: the preferred one when supported and usable, else
 * the first mode. `note` explains a fallback away from a usable-in-principle
 * preference (shown in the toolbar); an unsupported preference falls back
 * silently, since the switch already shows it disabled. A mode missing from
 * `availability` counts as unsupported; the first mode is always available.
 */
export function resolveHistoryView(
  preferred: HistoryViewMode,
  availability: Partial<Record<HistoryViewMode, HistoryViewAvailability>>
): { mode: HistoryViewMode; note?: string } {
  const fallback = HISTORY_VIEW_MODES[0];
  if (preferred === fallback) return { mode: fallback };
  const a = availability[preferred];
  if (!a?.supported) return { mode: fallback };
  if (a.unavailableReason) return { mode: fallback, note: a.unavailableReason };
  return { mode: preferred };
}

// --- Preview at revision ------------------------------------------------------

/** Which rendered view the Preview mode shows for a file. */
export type PreviewKind = "product" | "canvas" | "drawio" | "markdown";

/**
 * The Preview kind for a file, from the editor modes `createEditedFile()`
 * assigned it (see CLAUDE.md "Editor Modes"): a drawio diagram, a Mermaid
 * canvas, a markdown document, or an object type with at least one product.
 * Undefined = the file has no rendered view, so Preview is not offered.
 */
export function previewKindFor(
  modes: readonly string[] | undefined,
  productCount: number
): PreviewKind | undefined {
  if (!modes) return undefined;
  if (modes.includes("DRAWIO")) return "drawio";
  if (modes.includes("CANVAS")) return "canvas";
  if (modes.includes("MARKDOWN")) return "markdown";
  if (modes.includes("PRODUCT") && productCount > 0) return "product";
  return undefined;
}

// --- Restore this version -----------------------------------------------------

/** Whether "Restore this version" can run, with the button's tooltip. */
export interface RestoreState {
  enabled: boolean;
  title: string;
}

/**
 * Availability of "Restore this version" for the selected entry. Only a commit
 * can be restored (WORKTREE already is the editor content); `revision` is the
 * file's content as of that commit — undefined while loading, null when the
 * file did not exist there (e.g. the commit deleted it).
 */
export function restoreState(opts: {
  selection: HistorySelection | undefined;
  revision: string | null | undefined;
  liveContent: string;
}): RestoreState {
  const { selection, revision, liveContent } = opts;
  if (!selection || selection === WORKTREE) {
    return {
      enabled: false,
      title: "Select a commit to restore the file as of that commit",
    };
  }
  if (revision === undefined) {
    return { enabled: false, title: "Loading this version…" };
  }
  if (revision === null) {
    return { enabled: false, title: "The file did not exist at this commit" };
  }
  if (revision === liveContent) {
    return { enabled: false, title: "The editor already matches this version" };
  }
  return {
    enabled: true,
    title:
      "Load the file as of this commit into the editor as an unsaved edit (undoable; nothing is written to the repository)",
  };
}
