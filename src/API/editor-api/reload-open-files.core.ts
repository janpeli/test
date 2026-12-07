// Pure decision logic for re-reading open editor files after the working tree
// changed underneath them (pull, branch switch, discard, abort merge, external
// change). No app imports (CLAUDE.md "*.core.ts" convention); the store-bound
// wrapper is reload-open-files.ts.

/** The parts of an open EditedFile the decision needs. */
export interface OpenFileSnapshot {
  id: string;
  content: string;
  isDirty?: boolean;
  isNew?: boolean;
  mtimeMs?: number;
}

/** What reading the file from disk produced. */
export type DiskRead =
  | { kind: "ok"; content: string; mtimeMs: number }
  | { kind: "missing" }
  | { kind: "error"; message: string };

export type ReloadDecision =
  // Nothing to do (unchanged, new-unsaved file, or closed meanwhile).
  | { action: "skip" }
  // Same content on disk, only the mtime moved: refresh the save baseline.
  | { action: "touch"; mtimeMs: number }
  // Clean file whose disk content differs: replace content + baseline.
  | { action: "reload"; content: string; mtimeMs: number }
  // Clean file that no longer exists on disk: close its tab.
  | { action: "close" }
  // Dirty file whose disk copy changed / vanished: keep the user's edits, warn.
  | { action: "keep-dirty"; reason: "changed" | "missing" }
  // Reading failed for another reason: leave the file alone, warn.
  | { action: "error"; message: string };

/**
 * Decides what to do with one open file given its fresh disk read.
 * `file` is the editor state *after* the read finished (undefined = the tab
 * was closed meanwhile), so edits made during the read are respected.
 */
export function decideReload(
  file: OpenFileSnapshot | undefined,
  disk: DiskRead
): ReloadDecision {
  if (!file || file.isNew) return { action: "skip" };
  if (disk.kind === "error") return { action: "error", message: disk.message };

  if (file.isDirty) {
    if (disk.kind === "missing") return { action: "keep-dirty", reason: "missing" };
    // Without a known baseline we cannot tell whether disk moved — stay quiet;
    // the save path's conflict check still protects the file.
    if (file.mtimeMs !== undefined && disk.mtimeMs !== file.mtimeMs)
      return { action: "keep-dirty", reason: "changed" };
    return { action: "skip" };
  }

  if (disk.kind === "missing") return { action: "close" };
  if (disk.content !== file.content)
    return { action: "reload", content: disk.content, mtimeMs: disk.mtimeMs };
  if (disk.mtimeMs !== file.mtimeMs) return { action: "touch", mtimeMs: disk.mtimeMs };
  return { action: "skip" };
}

/**
 * Identity of a "kept dirty" warning, so the same situation is reported once:
 * the reason plus the disk mtime it was observed at (a vanished file has
 * none). A later reload that sees the same key stays quiet; a new disk change
 * (new mtime) or a different reason warns again. Null for other decisions.
 */
export function keepDirtyWarningKey(
  decision: ReloadDecision,
  disk: DiskRead
): string | null {
  if (decision.action !== "keep-dirty") return null;
  return disk.kind === "ok" ? `${decision.reason}:${disk.mtimeMs}` : decision.reason;
}

/**
 * Classifies a failed `getFileContent` IPC call: a vanished file surfaces as
 * an ENOENT error message (wrapped by Electron's "Error invoking remote
 * method …"), anything else is a real read error.
 */
export function classifyReadError(message: string): DiskRead {
  if (/\bENOENT\b|no such file or directory/i.test(message)) return { kind: "missing" };
  return { kind: "error", message };
}

/**
 * The active views a file should switch to when its content has conflict
 * markers: FORM and DRAWIO are hidden (neither can represent marker text —
 * the drawio iframe would keep showing, and autosave, a pre-conflict diagram)
 * and SOURCE
 * becomes the most recent view (last — the one a narrow editor displays).
 * Returns null when nothing needs to change (SOURCE already last and FORM not
 * shown, or the file has no SOURCE mode).
 */
const HIDDEN_WHEN_CONFLICTED: ReadonlySet<string> = new Set(["FORM", "DRAWIO"]);

export function viewsForConflictedFile(
  activeViews: readonly string[],
  modes: readonly string[] | undefined
): string[] | null {
  if (!(modes ?? []).includes("SOURCE")) return null;
  if (
    activeViews[activeViews.length - 1] === "SOURCE" &&
    !activeViews.some((v) => HIDDEN_WHEN_CONFLICTED.has(v))
  )
    return null;
  const rest = activeViews.filter(
    (v) => v !== "SOURCE" && !HIDDEN_WHEN_CONFLICTED.has(v)
  );
  return [...rest, "SOURCE"];
}
