// Pure helpers for the git write layer (no Node/Electron imports) so argument
// building, validation and error classification can be unit-tested in
// isolation. See git-write.ts for the process-bound callers.

/** Why an expected write failure happened — drives the UI's message/hint. */
export type GitWriteErrorKind =
  // Credentials missing/rejected (no prompt is ever shown — helper/agent only).
  | "auth"
  // Merge conflicts, or the operation is blocked by an unresolved merge.
  | "conflict"
  // The remote refused the push (behind / non-fast-forward / hook).
  | "rejected"
  // Nothing to do (nothing to commit / no merge to abort / no files given).
  | "nothing"
  // Local changes would be overwritten (switch / pull).
  | "dirty"
  // Remote unreachable / timed out.
  | "network"
  // Bad user input or unsupported state (branch name, no upstream, …).
  | "invalid"
  // Anything else; `message` carries git's own text.
  | "error";

/**
 * Result of every write operation. Expected failures are returned, never
 * thrown; only programmer errors (bad folder/paths from the renderer) throw.
 */
export type GitWriteResult =
  | { ok: true; summary?: string }
  | { ok: false; kind: GitWriteErrorKind; message: string };

export const ok = (summary?: string): GitWriteResult =>
  summary === undefined ? { ok: true } : { ok: true, summary };

export const fail = (kind: GitWriteErrorKind, message: string): GitWriteResult => ({
  ok: false,
  kind,
  message,
});

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

/** Inherited `GIT_*` variables that are kept (user's SSH setup). */
const KEPT_GIT_VARS = new Set(["GIT_SSH", "GIT_SSH_COMMAND", "GIT_SSH_VARIANT"]);
/** Non-`GIT_` variables that would launch a program / change git's output. */
const DROPPED_VARS = new Set([
  "EDITOR",
  "VISUAL",
  "PAGER",
  "LANGUAGE",
  "LC_MESSAGES",
  "LANG",
]);

/** The SSH command used when the user has configured none. */
export const BATCH_SSH_COMMAND = "ssh -o BatchMode=yes";

/**
 * Builds the child environment for write commands: the inherited env (HOME,
 * PATH, SSH_AUTH_SOCK, … — needed for identity, credential helpers and the
 * SSH agent) minus inherited `GIT_*` overrides (GIT_DIR, GIT_INDEX_FILE,
 * GIT_ASKPASS, …) and editor/pager variables, plus the non-interactive
 * settings. `LC_ALL=C` keeps git's messages English so `classifyGitError`
 * works regardless of the user's locale.
 *
 * `sshCommandConfigured`: the repo/user config sets `core.sshCommand` — then
 * GIT_SSH_COMMAND is not forced (it would override the config).
 */
export function buildWriteEnv(
  base: Record<string, string | undefined>,
  { sshCommandConfigured = false }: { sshCommandConfigured?: boolean } = {}
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (upper.startsWith("GIT_") && !KEPT_GIT_VARS.has(upper)) continue;
    if (DROPPED_VARS.has(upper)) continue;
    if (upper.startsWith("LC_")) continue;
    env[key] = value;
  }
  env.LC_ALL = "C";
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_EDITOR = ":";
  env.GIT_MERGE_AUTOEDIT = "no";
  // Git Credential Manager: never pop up a UI.
  env.GCM_INTERACTIVE = "never";
  const userSsh =
    env.GIT_SSH_COMMAND !== undefined || env.GIT_SSH !== undefined;
  if (!userSsh && !sshCommandConfigured) {
    env.GIT_SSH_COMMAND = BATCH_SSH_COMMAND;
  }
  return env;
}

/**
 * Global options prepended to every write command. `credential.interactive`
 * (git >= 2.46, ignored by older versions) stops helpers from prompting.
 */
export const WRITE_BASE_ARGS = [
  "-c",
  "core.quotepath=false",
  "-c",
  "color.ui=false",
  "-c",
  "credential.interactive=false",
  "--literal-pathspecs",
];

/** Timeout for network operations (fetch/pull/push): idle with no output. */
export const NETWORK_IDLE_TIMEOUT_MS = 60_000;
/** Hard cap for network operations regardless of progress output. */
export const NETWORK_HARD_TIMEOUT_MS = 15 * 60_000;
/** Hard cap for quick local operations (stage, unstage, discard, …). */
export const LOCAL_TIMEOUT_MS = 120_000;
/**
 * Hard cap for local operations that may run hooks or rewrite a large work
 * tree (commit with pre-commit/commit-msg hooks, switch, merge --abort).
 * Hooks can legitimately run test suites for minutes, so this is generous —
 * it only exists to stop a truly hung hook from blocking the folder forever.
 */
export const LONG_LOCAL_TIMEOUT_MS = 30 * 60_000;

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Throws unless `filePath` is a safe, normalized project-relative path: not
 * empty, not absolute, no `..`/`.`/empty segments, no trailing slash, not
 * starting with `-` (option injection), no NUL/control characters. Paths come
 * from the renderer (file ids), so a violation is a programmer error.
 */
export function assertValidWritePath(filePath: string): void {
  const bad = () => new Error(`Invalid file path: ${String(filePath)}`);
  if (typeof filePath !== "string" || filePath === "") throw bad();
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f]/.test(filePath)) throw bad();
  if (filePath.startsWith("-")) throw bad();
  if (filePath.startsWith("/") || filePath.startsWith("\\")) throw bad();
  if (/^[A-Za-z]:/.test(filePath)) throw bad();
  if (filePath.split(/[\\/]/).some((s) => s === ".." || s === "." || s === "")) {
    throw bad();
  }
}

/** Validates every path and returns them de-duplicated (order kept). */
export function normalizeWritePaths(paths: readonly string[]): string[] {
  if (!Array.isArray(paths)) throw new Error("Expected an array of paths");
  paths.forEach(assertValidWritePath);
  return [...new Set(paths)];
}

/** Splits `items` into chunks (keeps command lines short on Windows). */
export function chunk<T>(items: readonly T[], size = 100): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Validates a branch name against git's ref-format rules (the same ones
 * `git check-ref-format --branch` applies), plus: no leading `-`, no `@{`
 * (rules out `@{-1}` shorthand expansion), not `HEAD`. Returns an error
 * message, or null when valid. `git check-ref-format` is still run as the
 * authoritative check.
 */
export function branchNameError(name: string): string | null {
  if (typeof name !== "string" || name.trim() === "") {
    return "Branch name must not be empty";
  }
  const invalid = `'${name}' is not a valid branch name`;
  if (name.length > 200) return invalid;
  if (name.startsWith("-")) return invalid;
  if (name === "HEAD" || name === "@") return invalid;
  if (name.includes("@{")) return invalid;
  if (name.includes("..")) return invalid;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(name)) return invalid;
  if (name.startsWith("/") || name.endsWith("/") || name.includes("//")) {
    return invalid;
  }
  if (name.endsWith(".")) return invalid;
  for (const part of name.split("/")) {
    if (part.startsWith(".") || part.endsWith(".lock")) return invalid;
  }
  return null;
}

/** Commit message validation; returns an error message or null. */
export function commitMessageError(message: string): string | null {
  if (typeof message !== "string" || message.trim() === "") {
    return "Commit message must not be empty";
  }
  if (message.includes("\0")) return "Commit message must not contain NUL";
  return null;
}

// ---------------------------------------------------------------------------
// Remote / push planning
// ---------------------------------------------------------------------------

/**
 * The remote to fetch from: the branch's upstream remote, else the only
 * remote, else `origin` if present, else null.
 */
export function pickRemote(
  upstreamRemote: string | null,
  remotes: readonly string[]
): string | null {
  if (upstreamRemote && upstreamRemote !== "." && remotes.includes(upstreamRemote)) {
    return upstreamRemote;
  }
  if (remotes.length === 1) return remotes[0];
  if (remotes.includes("origin")) return "origin";
  return null;
}

export interface PushState {
  // Current branch, or null when detached.
  branch: string | null;
  // True when the branch has no commits yet.
  unborn: boolean;
  // `branch.<name>.remote` / `branch.<name>.merge` (null when unset).
  upstreamRemote: string | null;
  upstreamMerge: string | null;
  remotes: readonly string[];
  // Commits on the upstream not in HEAD (as of the last fetch); null when
  // unknown (no upstream / upstream ref gone).
  behind: number | null;
}

export type PushPlan =
  | { args: string[]; target: string; setUpstream: boolean }
  | { result: GitWriteResult };

/**
 * Decides how to push: to the configured upstream (explicit refspec, so a
 * differently named upstream works under `push.default=simple`), or — on a
 * branch's first push with exactly one remote — to `<remote>/<branch>` with
 * `--set-upstream`. Refuses when detached, unborn, behind, or the remote is
 * ambiguous. Never `--force`.
 */
export function planPush(s: PushState): PushPlan {
  if (s.branch === null) {
    return { result: fail("invalid", "Not on a branch (detached HEAD); nothing to push") };
  }
  if (s.unborn) {
    return { result: fail("nothing", "The branch has no commits yet") };
  }
  const src = `refs/heads/${s.branch}`;
  if (s.upstreamRemote && s.upstreamMerge) {
    if (s.upstreamRemote === ".") {
      return { result: fail("invalid", "The branch tracks a local branch; there is no remote to push to") };
    }
    if (s.behind !== null && s.behind > 0) {
      return {
        result: fail(
          "rejected",
          `The branch is ${s.behind} commit${s.behind === 1 ? "" : "s"} behind its upstream; pull first`
        ),
      };
    }
    const dest = s.upstreamMerge.startsWith("refs/heads/")
      ? s.upstreamMerge
      : `refs/heads/${s.upstreamMerge}`;
    return {
      args: ["push", "--porcelain", "--progress", s.upstreamRemote, `${src}:${dest}`],
      target: `${s.upstreamRemote}/${dest.slice("refs/heads/".length)}`,
      setUpstream: false,
    };
  }
  if (s.remotes.length === 0) {
    return { result: fail("invalid", "No remote is configured") };
  }
  if (s.remotes.length > 1) {
    return {
      result: fail(
        "invalid",
        `The branch has no upstream and there are several remotes (${s.remotes.join(", ")}); set the upstream with git first`
      ),
    };
  }
  const remote = s.remotes[0];
  return {
    args: ["push", "--porcelain", "--progress", "--set-upstream", remote, `${src}:${src}`],
    target: `${remote}/${s.branch}`,
    setUpstream: true,
  };
}

// ---------------------------------------------------------------------------
// Output parsing
// ---------------------------------------------------------------------------

/** Parses NUL-separated output (`-z`), dropping the empty tail. */
export function splitNul(raw: string): string[] {
  return raw.split("\0").filter((s) => s !== "");
}

/**
 * Which of the requested paths are untracked (exact matches only — a
 * directory pathspec never makes the files under it eligible for deletion).
 * `lsFilesOthers` is `git ls-files -z --others --exclude-standard` output
 * (cwd-relative = project-relative).
 */
export function untrackedSubset(
  requested: readonly string[],
  lsFilesOthers: string
): { untracked: string[]; tracked: string[] } {
  const others = new Set(splitNul(lsFilesOthers));
  const untracked: string[] = [];
  const tracked: string[] = [];
  for (const p of requested) (others.has(p) ? untracked : tracked).push(p);
  return { untracked, tracked };
}

/**
 * Repo-root-relative staged paths that lie outside the project folder
 * (`prefix` from `rev-parse --show-prefix`, "" at the repo root).
 */
export function stagedOutsideProject(prefix: string, staged: readonly string[]): string[] {
  if (prefix === "") return [];
  const p = prefix.endsWith("/") ? prefix : prefix + "/";
  return staged.filter((s) => !s.startsWith(p));
}

const PROGRESS_RE =
  /^(remote: )?(Enumerating|Counting|Compressing|Receiving|Resolving|Writing|Total|Delta|Unpacking|Updating files|Checking out files|Auto packing)\b/;

/**
 * Turns git's combined output into a short user-facing message: drops
 * `hint:` lines, progress output (`\r` redraws), porcelain push lines and
 * blank lines, strips `error:`/`fatal:` prefixes, caps the length.
 */
export function cleanGitMessage(raw: string, max = 1500): string {
  const lines: string[] = [];
  for (let line of raw.split("\n")) {
    // "\r\n" line ends (ssh) are plain ends; an inner "\r" is a progress
    // redraw — keep only the final state.
    line = line.replace(/\r+$/, "");
    const cr = line.lastIndexOf("\r");
    if (cr !== -1) line = line.slice(cr + 1);
    line = line.trimEnd();
    if (line.trim() === "") continue;
    if (/^hint:/.test(line)) continue;
    if (PROGRESS_RE.test(line)) continue;
    if (line === "Done") continue;
    line = line.replace(/^(error|fatal|warning): /, "");
    lines.push(line);
  }
  const out = lines.join("\n");
  return out.length > max ? out.slice(0, max - 1) + "…" : out;
}

/** True when output reports that a remote ref was rejected. */
const REJECTED_RE =
  /\[rejected\]|\[remote rejected\]|^!\s|failed to push some refs|Updates were rejected|non-fast-forward|\(fetch first\)/m;

/**
 * Classifies a failed git command's combined stdout+stderr into a
 * `GitWriteErrorKind`. Order matters: auth before network (an HTTP 403 also
 * says "unable to access"), conflict before dirty.
 */
export function classifyGitError(output: string): GitWriteErrorKind {
  const t = output;
  if (
    /terminal prompts disabled|could not read (Username|Password)|unable to get (password|username)|Authentication failed|Permission denied \(|Host key verification failed|Access denied|Invalid username or password|returned error: 40[13]|Repository not found/i.test(
      t
    ) &&
    !/Could not resolve host|Couldn't connect|Connection refused|Connection timed out|Network is unreachable|No route to host|ssh: connect to host|Could not resolve hostname|does not appear to be a git repository/i.test(
      t
    )
  ) {
    return "auth";
  }
  if (
    /CONFLICT \(|Automatic merge failed|unmerged files|path '.*' is unmerged|resolve your current index first|cannot switch branch while merging|not concluded your merge|MERGE_HEAD exists/i.test(
      t
    )
  ) {
    return "conflict";
  }
  if (
    /local changes to the following files would be overwritten|untracked working tree files would be (overwritten|removed)|Please commit your changes or stash them/i.test(
      t
    )
  ) {
    return "dirty";
  }
  if (REJECTED_RE.test(t)) return "rejected";
  if (
    /Could not resolve host|Couldn't connect to server|Connection refused|Connection timed out|Operation timed out|Network is unreachable|No route to host|Failed to connect|Connection reset|early EOF|remote end hung up unexpectedly|ssh: connect to host|Could not resolve hostname|timed out/i.test(
      t
    )
  ) {
    return "network";
  }
  if (
    /nothing to commit|no changes added to commit|nothing added to commit|There is no merge to abort/i.test(
      t
    )
  ) {
    return "nothing";
  }
  if (
    /is not a valid branch name|already exists|invalid reference|did not match any file|not a valid object name|No configured push destination|does not appear to be a git repository|no tracking information|no upstream|not currently on a branch|empty commit message|not a git repository/i.test(
      t
    )
  ) {
    return "invalid";
  }
  // A generic "could not read from remote repository" (ssh failure we did
  // not recognise above) is most likely a connectivity problem.
  if (/Could not read from remote repository/i.test(t)) return "network";
  return "error";
}

/** Builds the failure result for a git command's output. */
export function toFailure(output: string, fallback = "Git command failed"): GitWriteResult {
  const message = cleanGitMessage(output) || fallback;
  return fail(classifyGitError(output), message);
}

/** Parses `git push --porcelain` stdout: true when every ref was up to date. */
export function pushWasNoop(stdout: string): boolean {
  const refLines = stdout.split("\n").filter((l) => /^[ +\-*!=]\t/.test(l));
  return refLines.length > 0 && refLines.every((l) => l.startsWith("=\t"));
}

/** Summary for a successful pull from its stdout. */
export function pullSummary(stdout: string, target: string): string {
  if (/Already up[ -]to[ -]date/i.test(stdout)) return "Already up to date";
  if (/Fast-forward/.test(stdout)) return `Fast-forwarded to ${target}`;
  return `Merged ${target}`;
}

/** "N file(s)" helper for summaries. */
export function files(n: number): string {
  return `${n} file${n === 1 ? "" : "s"}`;
}
