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

// ---------------------------------------------------------------------------
// Blame
// ---------------------------------------------------------------------------

/** The hash `git blame` reports for lines not committed yet. */
export const UNCOMMITTED_HASH = "0000000000000000000000000000000000000000";

/** One line of `git blame` output for the working-tree file. */
export interface GitBlameLine {
  // 1-based line number in the working-tree file.
  line: number;
  // Commit hash, or UNCOMMITTED_HASH for lines not committed yet.
  hash: string;
  author: string;
  // ISO date (UTC) of the authoring time.
  date: string;
  // Commit subject ("" for uncommitted lines).
  summary: string;
  // The line's text as blamed (the file on disk, no line terminator). Lets the
  // renderer tell whether the blame still matches the editor buffer and map
  // form field paths against exactly the blamed text.
  content: string;
}

const BLAME_HEADER_RE = /^([0-9a-f]{40}) (\d+) (\d+)(?: (\d+))?$/;

/**
 * Parses `git blame --porcelain` output. Commit metadata (author, time,
 * summary) is printed only the first time a commit appears, so it is cached
 * per hash and applied to every later line of that commit.
 */
export function parseBlamePorcelain(raw: string): GitBlameLine[] {
  type Meta = { author: string; time: number; summary: string };
  const metas = new Map<string, Meta>();
  const out: GitBlameLine[] = [];
  let cur: { hash: string; line: number } | null = null;

  const lines = raw.split("\n");
  for (const l of lines) {
    if (cur === null) {
      const m = BLAME_HEADER_RE.exec(l);
      if (!m) continue;
      cur = { hash: m[1], line: Number(m[3]) };
      if (!metas.has(m[1])) metas.set(m[1], { author: "", time: 0, summary: "" });
      continue;
    }
    if (l.startsWith("\t")) {
      const meta = metas.get(cur.hash)!;
      const uncommitted = cur.hash === UNCOMMITTED_HASH;
      out.push({
        line: cur.line,
        hash: cur.hash,
        author: uncommitted ? "Not committed" : meta.author,
        date: new Date(meta.time * 1000).toISOString(),
        summary: uncommitted ? "" : meta.summary,
        content: l.slice(1),
      });
      cur = null;
      continue;
    }
    const sp = l.indexOf(" ");
    const key = sp === -1 ? l : l.slice(0, sp);
    const value = sp === -1 ? "" : l.slice(sp + 1);
    const meta = metas.get(cur.hash)!;
    if (key === "author") meta.author = value;
    else if (key === "author-time") meta.time = Number(value) || 0;
    else if (key === "summary") meta.summary = value;
  }
  return out;
}

/**
 * Blame for a file git has no committed version of (untracked file, unborn
 * branch): every line is "Not committed", dated `dateIso`.
 */
export function uncommittedBlame(content: string, dateIso: string): GitBlameLine[] {
  if (content === "") return [];
  const parts = content.split("\n");
  // A trailing newline terminates the last line rather than starting a new one.
  if (parts[parts.length - 1] === "") parts.pop();
  return parts.map((text, i) => ({
    line: i + 1,
    hash: UNCOMMITTED_HASH,
    author: "Not committed",
    date: dateIso,
    summary: "",
    content: text,
  }));
}

/**
 * True when `git blame` failed only because the file has no committed version
 * to blame against (untracked/new file, or a branch with no commits yet).
 */
export function isNoBlameBaseError(message: string): boolean {
  return /no such path .* in HEAD|no such ref: HEAD|does not have any commits yet|bad revision 'HEAD'/i.test(
    message
  );
}

// ---------------------------------------------------------------------------
// Branches
// ---------------------------------------------------------------------------

/** A local branch as listed by `git for-each-ref refs/heads`. */
export interface GitBranch {
  name: string;
  // True for the checked-out branch.
  current: boolean;
  // Upstream short name (e.g. "origin/main"), or null when none is set.
  upstream: string | null;
  // The upstream is configured but its remote-tracking ref no longer exists
  // (deleted on the remote and pruned by a fetch).
  upstreamGone: boolean;
}

/** `--format` for `git for-each-ref refs/heads` read by `parseBranchList`. */
export const BRANCH_FORMAT =
  "%(refname)%00%(HEAD)%00%(upstream:short)%00%(upstream:track)";

/** Parses `git for-each-ref --format=BRANCH_FORMAT refs/heads` output. */
export function parseBranchList(raw: string): GitBranch[] {
  const out: GitBranch[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    const [ref, head, upstream, track] = line.split("\0");
    if (!ref || !ref.startsWith("refs/heads/")) continue;
    out.push({
      name: ref.slice("refs/heads/".length),
      current: head === "*",
      upstream: upstream ? upstream : null,
      upstreamGone: !!upstream && /\bgone\b/.test(track ?? ""),
    });
  }
  return out;
}

/** One `git status --porcelain` entry (simple-git's `status.files` shape). */
export interface StatusFileEntry {
  path: string;
  /** Original path of a rename/copy (simple-git's `from`). */
  from?: string;
  index: string;
  working_dir: string;
}

export interface StatusGroups {
  staged: string[];
  modified: string[];
  deleted: string[];
  not_added: string[];
  conflicted: string[];
  unstaged: string[];
}

// Unmerged XY pairs (git-status(1), "Short Format").
const CONFLICT_PAIRS = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
const INDEX_CHANGES = new Set(["M", "T", "A", "D", "R", "C"]);

/**
 * Status groups from the raw porcelain entries. simple-git's own buckets miss
 * entries it has no parser for: a staged rename (`R `) lands only in
 * `renamed`, and `MD`/`AD` in no bucket at all — such files would vanish from
 * the Repo panel and a staged rename could never be committed. Same
 * semantics otherwise (plus intent-to-add ` A`, which simple-git also drops):
 * `modified`/`deleted` list a file whose index *or*
 * worktree side has that change; a rename/copy is listed under its new path.
 */
export function groupStatusFiles(files: readonly StatusFileEntry[]): StatusGroups {
  const g: StatusGroups = {
    staged: [],
    modified: [],
    deleted: [],
    not_added: [],
    conflicted: [],
    unstaged: [],
  };
  for (const { path, index: x, working_dir: y } of files) {
    if (x === "?" && y === "?") {
      g.not_added.push(path);
      continue;
    }
    if (x === "!") continue;
    if (CONFLICT_PAIRS.has(x + y)) {
      g.conflicted.push(path);
      continue;
    }
    if (INDEX_CHANGES.has(x)) g.staged.push(path);
    // y === "A": intent-to-add (`git add -N`, " A") — a new file whose
    // content isn't staged yet. Listed as a modified, unstaged change so it is
    // visible and can be staged ("Commit all" would commit it).
    if (x === "M" || x === "T" || y === "M" || y === "T" || y === "A") g.modified.push(path);
    if (x === "D" || y === "D") g.deleted.push(path);
    if (y === "M" || y === "T" || y === "D" || y === "A") g.unstaged.push(path);
  }
  return g;
}

/**
 * Staged renames inside the project: new project-relative path → old
 * project-relative path. Unstaging a rename must restore both paths, or the
 * old path's deletion stays staged. Renames whose old path lies outside the
 * project are left out (the Repo panel cannot address that path).
 */
export function stagedRenameSources(
  prefix: string,
  files: readonly StatusFileEntry[]
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of files) {
    if (f.index !== "R" || !f.from) continue;
    const to = toProjectRelative(prefix, f.path);
    const from = toProjectRelative(prefix, f.from);
    if (to !== null && from !== null) out[to] = from;
  }
  return out;
}

/** Repo-root paths of conflicted entries outside the project folder. */
export function conflictedOutsideProject(
  prefix: string,
  conflicted: readonly string[]
): string[] {
  return conflicted.filter((p) => toProjectRelative(prefix, p) === null);
}
