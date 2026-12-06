// Pure helpers for the git readers (no Node/Electron/simple-git imports) so they
// can be unit-tested in isolation. See git.ts for the process-bound callers.

export type GitCommitFileStatus = "A" | "M" | "D" | "R" | "C" | "T";

export interface GitCommitFile {
  status: GitCommitFileStatus;
  // Project-relative path (the new path for renames/copies).
  path: string;
  // Previous path, set for renames/copies only.
  oldPath?: string;
}

export interface ParsedCommit {
  hash: string;
  message: string;
  author_name: string;
  date: string;
  files: GitCommitFile[];
}

/** Record separator that starts every commit in our custom log format. */
const RECORD_SEP = "\x1e";

/**
 * `--format` used for every log read: a record separator, then NUL-separated
 * hash / author / ISO date / subject, closed by a NUL. `--name-status` output
 * (if requested) follows after the closing NUL.
 */
export const LOG_FORMAT = "%x1e%H%x00%an%x00%aI%x00%s%x00";

/**
 * Converts a repo-root-relative path to a project-relative one. `prefix` is the
 * project folder's location inside the repo as printed by
 * `git rev-parse --show-prefix` ("" at the repo root, otherwise "sub/dir/").
 * Returns null when the path lies outside the project folder.
 */
export function toProjectRelative(
  prefix: string,
  repoPath: string
): string | null {
  if (prefix === "") return repoPath;
  const p = prefix.endsWith("/") ? prefix : prefix + "/";
  if (!repoPath.startsWith(p)) return null;
  const rest = repoPath.slice(p.length);
  return rest === "" ? null : rest;
}

/** Maps a list of repo paths to project-relative ones, dropping outsiders. */
export function mapToProjectRelative(
  prefix: string,
  repoPaths: readonly string[]
): string[] {
  const out: string[] = [];
  for (const p of repoPaths) {
    const rel = toProjectRelative(prefix, p);
    if (rel !== null) out.push(rel);
  }
  return out;
}

const STATUS_LETTERS = new Set(["A", "M", "D", "R", "C", "T"]);

/**
 * Parses `--name-status` lines ("M\tpath", "R100\told\tnew"). Paths are used as
 * printed (callers pass `--relative`, so they are already project-relative).
 * Unknown status letters (U, X, …) are skipped.
 */
export function parseNameStatus(raw: string): GitCommitFile[] {
  const files: GitCommitFile[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    const parts = line.split("\t");
    const letter = parts[0]?.[0];
    if (!letter || !STATUS_LETTERS.has(letter)) continue;
    const status = letter as GitCommitFileStatus;
    if ((status === "R" || status === "C") && parts.length >= 3) {
      files.push({ status, path: parts[2], oldPath: parts[1] });
    } else if (parts.length >= 2) {
      files.push({ status, path: parts[1] });
    }
  }
  return files;
}

/** Parses the output of `git log --format=LOG_FORMAT [--name-status]`. */
export function parseLog(raw: string): ParsedCommit[] {
  const commits: ParsedCommit[] = [];
  for (const record of raw.split(RECORD_SEP)) {
    if (record.trim() === "") continue;
    const fields = record.split("\0");
    if (fields.length < 4) continue;
    const [hash, author_name, date, message] = fields;
    commits.push({
      hash,
      author_name,
      date,
      message,
      files: parseNameStatus(fields.slice(4).join("\0")),
    });
  }
  return commits;
}

/**
 * Per-file history commits: the file's `path` at each commit and, on the commit
 * that renamed it, the `oldPath`. With `--follow` git lists exactly the tracked
 * file per commit; the first entry is used.
 */
export function toFileHistory(
  commits: readonly ParsedCommit[]
): { hash: string; message: string; author_name: string; date: string; path?: string; oldPath?: string }[] {
  return commits.map((c) => {
    const f = c.files[0];
    const base = {
      hash: c.hash,
      message: c.message,
      author_name: c.author_name,
      date: c.date,
    };
    if (!f) return base;
    return f.oldPath !== undefined
      ? { ...base, path: f.path, oldPath: f.oldPath }
      : { ...base, path: f.path };
  });
}

const REV_RE = /^(HEAD|[0-9a-f]{4,40})\^?$/;

/** Throws unless `rev` is `HEAD` or a hex hash, optionally followed by `^`. */
export function assertValidRev(rev: string): void {
  if (typeof rev !== "string" || !REV_RE.test(rev)) {
    throw new Error(`Invalid git revision: ${String(rev)}`);
  }
}

/**
 * Throws unless `filePath` is a safe project-relative path: not empty, not
 * absolute, no `..` segments, not starting with `-` (option injection), no NUL.
 */
export function assertValidRelativePath(filePath: string): void {
  const bad = () => new Error(`Invalid file path: ${String(filePath)}`);
  if (typeof filePath !== "string" || filePath === "") throw bad();
  if (filePath.includes("\0")) throw bad();
  if (filePath.startsWith("-")) throw bad();
  if (filePath.startsWith("/") || filePath.startsWith("\\")) throw bad();
  if (/^[A-Za-z]:/.test(filePath)) throw bad();
  if (filePath.split(/[\\/]/).some((s) => s === "..")) throw bad();
}

/** True when a git error means "this path/revision has no such object". */
export function isMissingObjectError(message: string): boolean {
  return /does not exist in|exists on disk, but not in|unknown revision|bad revision|invalid object name|not a valid object name|ambiguous argument/i.test(
    message
  );
}

/** True when a git error means "the branch has no commits yet". */
export function isUnbornBranchError(message: string): boolean {
  return /does not have any commits yet|bad default revision|unknown revision or path|ambiguous argument 'HEAD'|invalid object name 'HEAD'/i.test(
    message
  );
}
