import { simpleGit, type SimpleGit } from "simple-git";
import { assertAbsoluteCleanPath } from "./utils";
import { FileWriter } from "../file-writer";
import {
  BRANCH_FORMAT,
  LOG_FORMAT,
  groupStatusFiles,
  stagedRenameSources,
  conflictedOutsideProject,
  assertValidRelativePath,
  assertValidRev,
  isMissingObjectError,
  isNoBlameBaseError,
  isUnbornBranchError,
  mapToProjectRelative,
  parseBranchList,
  parseLog,
  parseBlamePorcelain,
  parseNameStatus,
  toFileHistory,
  uncommittedBlame,
  type GitBlameLine,
  type GitBranch,
  type GitCommitFile,
} from "./git.core";

export type {
  GitCommitFile,
  GitCommitFileStatus,
  GitBlameLine,
  GitBranch,
} from "./git.core";

// Serializable shapes returned to the renderer over IPC. Deliberately decoupled
// from simple-git's own result types so the renderer never imports simple-git.

export interface GitCommit {
  hash: string;
  message: string;
  author_name: string;
  // ISO-ish date string as produced by `git log` (e.g. simple-git's `date`).
  date: string;
  // Only set by per-file history: the file's project-relative path at this
  // commit, and (on the commit that renamed it) its previous path.
  path?: string;
  oldPath?: string;
}

export interface GitRemote {
  name: string;
  url: string;
}

export interface GitInfo {
  // false when the folder is not inside a git work tree, or when git is
  // unavailable / errored. Every other field is then at its empty default.
  isRepo: boolean;
  // Current branch name, or null when detached / on an unborn branch.
  branch: string | null;
  // Upstream tracking ref (e.g. "origin/main"), or null when none.
  tracking: string | null;
  ahead: number;
  behind: number;
  staged: string[];
  modified: string[];
  deleted: string[];
  // Untracked files (git's "not added").
  not_added: string[];
  conflicted: string[];
  // Conflicted paths outside the project folder (repo-root relative). They
  // block a commit (conflicts are checked repo-wide) but the Repo panel can't
  // list them as files.
  conflictedOutside: string[];
  // Staged renames inside the project: new path → old path (both
  // project-relative). Unstage must restore both.
  stagedRenames: Record<string, string>;
  // Tracked paths with unstaged working-tree changes (status "XM"/"XD"), i.e.
  // the ones a discard (restore from the index) actually changes. A fully
  // staged change ("M ", "D ") is not listed.
  unstaged: string[];
  // HEAD resolves to a commit (false on an unborn branch). Repo-wide, unlike
  // `commits`, which is scoped to the project folder.
  hasCommits: boolean;
  // Most recent commit first.
  commits: GitCommit[];
  remotes: GitRemote[];
  // Local branch names (sorted as git lists them).
  localBranches: string[];
  // A merge is in progress (MERGE_HEAD exists): conflicts may be pending,
  // committing concludes the merge, `gitAbortMerge` aborts it.
  mergeInProgress: boolean;
  // The current branch's upstream is configured but its remote-tracking ref
  // is gone (deleted on the remote and pruned).
  upstreamGone: boolean;
}

function emptyGitInfo(isRepo: boolean): GitInfo {
  return {
    isRepo,
    branch: null,
    tracking: null,
    ahead: 0,
    behind: 0,
    staged: [],
    modified: [],
    deleted: [],
    not_added: [],
    conflicted: [],
    conflictedOutside: [],
    stagedRenames: {},
    unstaged: [],
    hasCommits: false,
    commits: [],
    remotes: [],
    localBranches: [],
    mergeInProgress: false,
    upstreamGone: false,
  };
}

/**
 * Creates a simple-git instance for `folderPath`. `GIT_OPTIONAL_LOCKS=0` stops
 * `git status` from refreshing/rewriting `.git/index`, so our own reads never
 * trigger the `.git` watcher. `--literal-pathspecs` is passed per command.
 */
export function openGit(folderPath: string): SimpleGit {
  // simple-git strips inherited GIT_* variables (GIT_EDITOR etc.) and rejects an
  // explicit one unless allow-listed; GIT_OPTIONAL_LOCKS is ours, so permit it.
  return simpleGit({
    baseDir: folderPath,
    allowEnvironment: ["GIT_OPTIONAL_LOCKS"],
  }).env("GIT_OPTIONAL_LOCKS", "0");
}

// `core.quotepath=false` keeps non-ASCII names unescaped in name-status output.
const BASE = ["-c", "core.quotepath=false", "--literal-pathspecs"];

/** The project folder's location inside the repo ("" or "sub/dir/"). */
async function getPrefix(git: SimpleGit): Promise<string> {
  return (await git.raw(["rev-parse", "--show-prefix"])).trim();
}

/**
 * Reads the project-scoped log. An unborn branch (no commits yet) makes
 * `git log` exit non-zero; that yields `[]`, any other failure is re-thrown.
 */
async function readLog(
  git: SimpleGit,
  args: string[]
): Promise<ReturnType<typeof parseLog>> {
  try {
    const raw = await git.raw([...BASE, "log", `--format=${LOG_FORMAT}`, ...args]);
    return parseLog(raw);
  } catch (e) {
    if (isUnbornBranchError(String(e instanceof Error ? e.message : e))) {
      return [];
    }
    throw e;
  }
}

function toCommit(c: { hash: string; message: string; author_name: string; date: string }): GitCommit {
  return {
    hash: c.hash,
    message: c.message,
    author_name: c.author_name,
    date: c.date,
  };
}

/**
 * Reads read-only git information for `folderPath`. Returns `isRepo: false`
 * (with empty defaults) when the folder is simply not a git repository — an
 * expected state the renderer presents on its own. A genuine git failure
 * (git unavailable, locked index, permissions, corruption, …) is re-thrown so
 * the renderer can surface it as an error rather than mislabel the repo as
 * "not a repository". All paths are project-relative (the same ids as
 * `getFileContent`); entries outside the project folder are dropped. This
 * handler stays a dumb reader; it never mutates the repository.
 */
export async function getGitInfo(folderPath: string): Promise<GitInfo> {
  assertAbsoluteCleanPath(folderPath);

  try {
    const git = openGit(folderPath);

    if (!(await git.checkIsRepo())) {
      return emptyGitInfo(false);
    }

    const [status, commits, remotes, prefix, branches, mergeInProgress, hasCommits] =
      await Promise.all([
        git.status(),
        // Unborn branch → zero commits (see readLog).
        readLog(git, ["--max-count=20", "--", "."]),
        git.getRemotes(true),
        getPrefix(git),
        readBranches(git),
        readMergeInProgress(git),
        readRefExists(git, "HEAD"),
      ]);

    const rel = (paths: string[]) => mapToProjectRelative(prefix, paths);
    // From the raw entries, not simple-git's buckets (which drop staged
    // renames and MD/AD — see groupStatusFiles).
    const groups = groupStatusFiles(status.files);

    return {
      isRepo: true,
      // Detached HEAD: simple-git reports current "HEAD" (detached: true);
      // the renderer's contract is branch === null.
      branch: status.detached ? null : (status.current ?? null),
      tracking: status.tracking ?? null,
      ahead: status.ahead,
      behind: status.behind,
      staged: rel(groups.staged),
      modified: rel(groups.modified),
      deleted: rel(groups.deleted),
      not_added: rel(groups.not_added),
      conflicted: rel(groups.conflicted),
      conflictedOutside: conflictedOutsideProject(prefix, groups.conflicted),
      stagedRenames: stagedRenameSources(prefix, status.files),
      unstaged: rel(groups.unstaged),
      hasCommits,
      commits: commits.map(toCommit),
      remotes: remotes.map((r) => ({
        name: r.name,
        url: r.refs.fetch || r.refs.push || "",
      })),
      localBranches: branches.map((b) => b.name),
      mergeInProgress,
      upstreamGone: branches.some((b) => b.current && b.upstreamGone),
    };
  } catch (e) {
    // A real failure: git is unavailable, or the folder is a repo whose read
    // threw (locked index, permissions, corruption, …). The plain non-repo
    // case already returned above, so don't disguise this as "not a
    // repository" — propagate so the renderer surfaces the actual error.
    console.error("getGitInfo failed for", folderPath, e);
    throw e;
  }
}

/** Local branches (empty on a fresh repo with no commits). */
async function readBranches(git: SimpleGit): Promise<GitBranch[]> {
  const raw = await git.raw([
    "for-each-ref",
    `--format=${BRANCH_FORMAT}`,
    "refs/heads",
  ]);
  return parseBranchList(raw);
}

/**
 * True while a merge is in progress. `rev-parse -q --verify` exits 1 with no
 * output when MERGE_HEAD is absent (simple-git then resolves with ""; a
 * rejection is treated the same way).
 */
async function readMergeInProgress(git: SimpleGit): Promise<boolean> {
  return readRefExists(git, "MERGE_HEAD");
}

/** True when `ref` resolves (same `rev-parse -q --verify` semantics as above). */
async function readRefExists(git: SimpleGit, ref: string): Promise<boolean> {
  try {
    const out = await git.raw(["rev-parse", "-q", "--verify", ref]);
    return out.trim() !== "";
  } catch {
    return false;
  }
}

/**
 * Lists local branches with their upstream and whether it is gone. `[]` for a
 * non-repo folder or a repo with no commits. Read-only; a genuine git failure
 * is re-thrown.
 */
export async function listBranches(folderPath: string): Promise<GitBranch[]> {
  assertAbsoluteCleanPath(folderPath);
  try {
    const git = openGit(folderPath);
    if (!(await git.checkIsRepo())) return [];
    return await readBranches(git);
  } catch (e) {
    console.error("listBranches failed for", folderPath, e);
    throw e;
  }
}

/**
 * Reads the commit history for a single file (`filePath`, project-relative —
 * the same id used by `getFileContent`), following renames (`--follow`): each
 * commit carries the file's `path` at that commit and, on the commit that
 * renamed it, the `oldPath`. Returns an empty list when the folder is not a
 * repository or the file simply has no history (e.g. a freshly created,
 * never-committed file). A genuine git failure is re-thrown, matching
 * `getGitInfo`'s semantics. Read-only; never mutates the repository.
 */
export async function getFileGitHistory(
  folderPath: string,
  filePath: string
): Promise<GitCommit[]> {
  assertAbsoluteCleanPath(folderPath);
  assertValidRelativePath(filePath);

  try {
    const git = openGit(folderPath);

    if (!(await git.checkIsRepo())) {
      return [];
    }

    const commits = await readLog(git, [
      "--follow",
      "--relative",
      "--name-status",
      "-M",
      "--max-count=50",
      "--",
      filePath,
    ]);
    return toFileHistory(commits);
  } catch (e) {
    console.error("getFileGitHistory failed for", filePath, e);
    throw e;
  }
}

/**
 * Paged, project-scoped commit log (`skip` commits skipped, at most `maxCount`
 * returned, newest first). Returns `[]` when the folder is not a repository or
 * the branch is unborn. A genuine git failure is re-thrown. Read-only.
 */
export async function getCommitLog(
  folderPath: string,
  skip: number,
  maxCount: number
): Promise<GitCommit[]> {
  assertAbsoluteCleanPath(folderPath);
  const s = Math.max(0, Math.floor(Number(skip)) || 0);
  const m = Math.min(1000, Math.max(1, Math.floor(Number(maxCount)) || 1));

  try {
    const git = openGit(folderPath);

    if (!(await git.checkIsRepo())) {
      return [];
    }

    const commits = await readLog(git, [
      `--skip=${s}`,
      `--max-count=${m}`,
      "--",
      ".",
    ]);
    return commits.map(toCommit);
  } catch (e) {
    console.error("getCommitLog failed for", folderPath, e);
    throw e;
  }
}

/**
 * Reads `filePath` (project-relative) as it was at `rev` (`HEAD`, a hash, or
 * either followed by `^`). Returns null when the path does not exist at that
 * revision (added/deleted file, `<root-hash>^`, unborn HEAD) or the folder is
 * not a repository; any other git failure is re-thrown. Read-only.
 */
export async function getFileAtRevision(
  folderPath: string,
  filePath: string,
  rev: string
): Promise<string | null> {
  assertAbsoluteCleanPath(folderPath);
  assertValidRev(rev);
  assertValidRelativePath(filePath);

  try {
    const git = openGit(folderPath);

    if (!(await git.checkIsRepo())) {
      return null;
    }

    // `./` makes the path cwd-relative, so it works when the project is a
    // subfolder of the repo.
    return await git.raw([...BASE, "show", `${rev}:./${filePath}`]);
  } catch (e) {
    if (isMissingObjectError(String(e instanceof Error ? e.message : e))) {
      return null;
    }
    console.error("getFileAtRevision failed for", filePath, rev, e);
    throw e;
  }
}

/**
 * Lists the files (project-scoped, project-relative paths) a commit touched,
 * with renames detected. Works for the root commit. Returns `[]` when the
 * folder is not a repository. A genuine git failure is re-thrown. Read-only.
 */
export async function getCommitFiles(
  folderPath: string,
  hash: string
): Promise<GitCommitFile[]> {
  assertAbsoluteCleanPath(folderPath);
  assertValidRev(hash);

  try {
    const git = openGit(folderPath);

    if (!(await git.checkIsRepo())) {
      return [];
    }

    const raw = await git.raw([
      ...BASE,
      "show",
      "--format=",
      "--name-status",
      "-M",
      "--relative",
      hash,
    ]);
    return parseNameStatus(raw);
  } catch (e) {
    console.error("getCommitFiles failed for", hash, e);
    throw e;
  }
}

/**
 * Blames the **working-tree file on disk** (`filePath`, project-relative):
 * one entry per line, uncommitted lines carrying the all-zero hash. A file git
 * has no committed version of (untracked/new file, unborn branch) yields every
 * line as uncommitted; a file missing on disk or a non-repo folder yields `[]`.
 * Any other git failure is re-thrown. Read-only; never mutates the repository.
 */
export async function getFileBlame(
  folderPath: string,
  filePath: string
): Promise<GitBlameLine[]> {
  assertAbsoluteCleanPath(folderPath);
  assertValidRelativePath(filePath);

  try {
    const git = openGit(folderPath);

    if (!(await git.checkIsRepo())) {
      return [];
    }

    // The path is cwd-relative (cwd = project folder), so this also works
    // when the project is a subfolder of the repo.
    const raw = await git.raw([
      "-c",
      "core.quotepath=false",
      "blame",
      "--porcelain",
      "--",
      filePath,
    ]);
    return parseBlamePorcelain(raw);
  } catch (e) {
    if (isNoBlameBaseError(String(e instanceof Error ? e.message : e))) {
      return readUncommittedBlame(folderPath, filePath);
    }
    console.error("getFileBlame failed for", filePath, e);
    throw e;
  }
}

async function readUncommittedBlame(
  folderPath: string,
  filePath: string
): Promise<GitBlameLine[]> {
  try {
    const content = await new FileWriter(folderPath).readTextFile(filePath);
    return uncommittedBlame(content, new Date().toISOString());
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return [];
    throw e;
  }
}
