// Git write operations (stage, commit, sync, branches, merge abort). Kept apart
// from the read-only reader (./git.ts) so the reader can stay a dumb reader.
//
// Commands run through `child_process.spawn` rather than simple-git: we need
// the full inherited environment (HOME for identity/credential helpers,
// SSH_AUTH_SOCK for the agent) plus our non-interactive overrides, exact exit
// codes (simple-git resolves a non-zero exit with empty stderr — e.g.
// "nothing to commit" — as success), and idle/hard timeouts on network ops.
//
// Safety: never `--force`, `reset --hard`, `clean` or `push --force`. The only
// file deletion is discarding an untracked file, and only for paths that
// `git ls-files --others --exclude-standard` reports untracked inside the
// project (exact match). Expected failures are returned as `GitWriteResult`;
// only programmer errors (bad folder/paths) throw.

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { assertAbsoluteCleanPath } from "./utils";
import {
  LOCAL_TIMEOUT_MS,
  LONG_LOCAL_TIMEOUT_MS,
  NETWORK_HARD_TIMEOUT_MS,
  NETWORK_IDLE_TIMEOUT_MS,
  WRITE_BASE_ARGS,
  branchNameError,
  buildWriteEnv,
  chunk,
  commitMessageError,
  fail,
  files,
  normalizeWritePaths,
  ok,
  pickRemote,
  planPush,
  pullSummary,
  pushWasNoop,
  splitNul,
  stagedOutsideProject,
  toFailure,
  untrackedSubset,
  type GitWriteResult,
} from "./git-write.core";

export type { GitWriteResult, GitWriteErrorKind } from "./git-write.core";

export interface GitCommitOptions {
  // Stage all modified/deleted **tracked** files inside the project before
  // committing (`git add --update -- .`). Untracked files are not added.
  all?: boolean;
}

export interface GitCreateBranchOptions {
  // Switch to the new branch after creating it.
  switch?: boolean;
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  // Whether this was a network op (fetch/pull/push): decides how a timeout is
  // classified.
  network?: boolean;
  // Spawn failure (git not installed, cwd missing, …).
  spawnError?: Error;
}

interface RunOptions {
  network?: boolean;
  input?: string;
  /** Local ops that may run hooks / touch the whole tree: long hard cap. */
  slow?: boolean;
}

/** True when the repo/user config sets `core.sshCommand`. */
async function sshCommandConfigured(cwd: string): Promise<boolean> {
  const r = await run(cwd, ["config", "--get", "core.sshCommand"]);
  return r.code === 0 && r.stdout.trim() !== "";
}

const GROUP_KILL = process.platform !== "win32";
/** After git exits, how long to wait for its pipes to close before settling. */
const EXIT_DRAIN_GRACE_MS = 2000;

/** Running git children, so they can be stopped when the app quits. */
const liveChildren = new Set<ChildProcess>();

/**
 * Kills every running git write command (and, on POSIX, its process group —
 * helpers, hooks). Called when the window closes / the app quits: git runs
 * detached in its own group, so it would otherwise keep going (a pull merging,
 * a push, a hook) with no UI left to report the outcome.
 */
export function killAllGitWrites(): void {
  for (const child of liveChildren) {
    try {
      if (GROUP_KILL && child.pid) process.kill(-child.pid, "SIGTERM");
      else child.kill("SIGTERM");
    } catch {
      // Already gone.
    }
  }
  liveChildren.clear();
}

function run(
  cwd: string,
  args: string[],
  { network = false, input, slow = false }: RunOptions = {},
  env: Record<string, string> = buildWriteEnv(process.env)
): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let exitCode: number | null | undefined;
    const child = spawn("git", [...WRITE_BASE_ARGS, ...args], {
      cwd,
      // ProcessEnv is augmented with app-specific required keys; the child
      // only needs a plain string map.
      env: env as unknown as NodeJS.ProcessEnv,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      // Own process group on POSIX so a timeout also kills git's helpers
      // (git-remote-https, ssh), which would otherwise keep the pipes open.
      detached: GROUP_KILL,
    });
    liveChildren.add(child);

    const signal = (sig: NodeJS.Signals) => {
      try {
        if (GROUP_KILL && child.pid) process.kill(-child.pid, sig);
        else child.kill(sig);
      } catch {
        // Already gone.
      }
    };
    const kill = () => {
      // git already exited; only a helper holds the pipes — not a timeout.
      if (exitCode !== undefined) {
        finish({ code: exitCode, stdout, stderr, timedOut: false });
        return;
      }
      timedOut = true;
      signal("SIGTERM");
      setTimeout(() => signal("SIGKILL"), 2000).unref();
    };
    const hard = setTimeout(
      kill,
      network
        ? NETWORK_HARD_TIMEOUT_MS
        : slow
          ? LONG_LOCAL_TIMEOUT_MS
          : LOCAL_TIMEOUT_MS
    );
    let idle: NodeJS.Timeout | undefined;
    const bumpIdle = () => {
      if (!network) return;
      if (idle) clearTimeout(idle);
      idle = setTimeout(kill, NETWORK_IDLE_TIMEOUT_MS);
    };
    bumpIdle();

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d: string) => {
      stdout += d;
      bumpIdle();
    });
    child.stderr.on("data", (d: string) => {
      stderr += d;
      bumpIdle();
    });
    const finish = (r: RunResult) => {
      if (settled) return;
      settled = true;
      liveChildren.delete(child);
      clearTimeout(hard);
      if (idle) clearTimeout(idle);
      resolve({ ...r, network });
    };
    child.on("error", (spawnError) =>
      finish({ code: null, stdout, stderr, timedOut, spawnError })
    );
    child.on("close", (code) => finish({ code, stdout, stderr, timedOut }));
    // 'close' waits for the pipes, which a helper that outlives git (an ssh
    // ControlPersist master, a credential daemon) can hold open forever. Once
    // git itself has exited, give the pipes a short grace period to drain,
    // then settle with git's exit code — a lingering helper must neither turn
    // a success into a timeout nor block the per-folder queue.
    child.on("exit", (code) => {
      exitCode = code;
      if (timedOut) {
        finish({ code, stdout, stderr, timedOut });
        return;
      }
      setTimeout(
        () => finish({ code, stdout, stderr, timedOut: false }),
        EXIT_DRAIN_GRACE_MS
      ).unref();
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(input ?? "");
  });
}

/** Maps a non-zero/failed run to a `GitWriteResult` failure. */
function failure(r: RunResult): GitWriteResult {
  if (r.spawnError) {
    const code = (r.spawnError as NodeJS.ErrnoException).code;
    return fail(
      "error",
      code === "ENOENT"
        ? "Git is not installed or not on PATH"
        : r.spawnError.message
    );
  }
  if (r.timedOut) {
    return r.network
      ? fail("network", "The git operation timed out")
      : fail("error", "The git operation timed out (a hook may be hanging)");
  }
  return toFailure(`${r.stdout}\n${r.stderr}`);
}

const succeeded = (r: RunResult) => r.code === 0 && !r.spawnError && !r.timedOut;

// One mutation at a time per folder: concurrent git writes would race on
// `.git/index.lock`.
const queues = new Map<string, Promise<unknown>>();
function serialized<T>(folderPath: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(folderPath) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.catch(() => undefined);
  queues.set(folderPath, tail);
  void tail.then(() => {
    if (queues.get(folderPath) === tail) queues.delete(folderPath);
  });
  return next;
}

/**
 * Common wrapper: validates the folder (throws — programmer error), checks
 * that it is inside a work tree (returns `invalid` otherwise), serializes per
 * folder, and turns unexpected throws into an `error` result.
 */
async function writeOp(
  folderPath: string,
  name: string,
  fn: () => Promise<GitWriteResult>
): Promise<GitWriteResult> {
  assertAbsoluteCleanPath(folderPath);
  return serialized(folderPath, async () => {
    try {
      if (!fs.existsSync(folderPath)) {
        return fail("invalid", `Folder does not exist: ${folderPath}`);
      }
      const probe = await run(folderPath, ["rev-parse", "--is-inside-work-tree"]);
      if (probe.spawnError) return failure(probe);
      if (!succeeded(probe) || probe.stdout.trim() !== "true") {
        return fail("invalid", "Not a git repository");
      }
      return await fn();
    } catch (e) {
      console.error(`git ${name} failed for`, folderPath, e);
      return fail("error", e instanceof Error ? e.message : String(e));
    }
  });
}

// ---------------------------------------------------------------------------
// Repo state helpers
// ---------------------------------------------------------------------------

async function hasHead(cwd: string): Promise<boolean> {
  const r = await run(cwd, ["rev-parse", "-q", "--verify", "HEAD"]);
  return succeeded(r) && r.stdout.trim() !== "";
}

async function mergeInProgress(cwd: string): Promise<boolean> {
  const r = await run(cwd, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]);
  return succeeded(r) && r.stdout.trim() !== "";
}

/** Current branch name, or null when detached. Works on unborn branches. */
async function currentBranch(cwd: string): Promise<string | null> {
  const r = await run(cwd, ["symbolic-ref", "-q", "--short", "HEAD"]);
  return succeeded(r) && r.stdout.trim() !== "" ? r.stdout.trim() : null;
}

async function configValue(cwd: string, key: string): Promise<string | null> {
  const r = await run(cwd, ["config", "--get", key]);
  return succeeded(r) && r.stdout.trim() !== "" ? r.stdout.trim() : null;
}

async function remoteNames(cwd: string): Promise<string[]> {
  const r = await run(cwd, ["remote"]);
  return succeeded(r) ? r.stdout.split("\n").map((s) => s.trim()).filter(Boolean) : [];
}

async function branchExists(cwd: string, name: string): Promise<boolean> {
  const r = await run(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`]);
  return r.code === 0;
}

async function networkEnv(cwd: string): Promise<Record<string, string>> {
  return buildWriteEnv(process.env, {
    sshCommandConfigured: await sshCommandConfigured(cwd),
  });
}

/** Validates a branch name (pure rules + `git check-ref-format --branch`). */
async function checkBranchName(cwd: string, name: string): Promise<GitWriteResult | null> {
  const err = branchNameError(name);
  if (err) return fail("invalid", err);
  const r = await run(cwd, ["check-ref-format", "--branch", name]);
  if (!succeeded(r) || r.stdout.trim() !== name) {
    return fail("invalid", `'${name}' is not a valid branch name`);
  }
  return null;
}

/** Runs one command per chunk of paths; stops at the first failure. */
async function runChunked(
  cwd: string,
  paths: string[],
  build: (chunk: string[]) => string[]
): Promise<GitWriteResult | null> {
  for (const c of chunk(paths)) {
    const r = await run(cwd, build(c));
    if (!succeeded(r)) return failure(r);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Operations. All paths are project-relative (= file ids); git runs with the
// project folder as cwd, so pathspecs resolve correctly when the project is a
// subfolder of the repository.
// ---------------------------------------------------------------------------

/** Stages files (modifications, new files and deletions; marks conflicts resolved). */
export async function stageFiles(folderPath: string, paths: string[]): Promise<GitWriteResult> {
  const list = normalizeWritePaths(paths);
  return writeOp(folderPath, "stage", async () => {
    if (list.length === 0) return fail("nothing", "No files selected");
    const err = await runChunked(folderPath, list, (c) => ["add", "--all", "--", ...c]);
    return err ?? ok(`Staged ${files(list.length)}`);
  });
}

/**
 * Unstages files (index ← HEAD, working tree untouched). On an unborn branch
 * (no HEAD) `git restore --staged` fails, so `git reset -- <paths>` (path
 * form = index only) removes them from the index instead; `git rm --cached`
 * would refuse files whose index and working-tree versions differ.
 */
export async function unstageFiles(folderPath: string, paths: string[]): Promise<GitWriteResult> {
  const list = normalizeWritePaths(paths);
  return writeOp(folderPath, "unstage", async () => {
    if (list.length === 0) return fail("nothing", "No files selected");
    const born = await hasHead(folderPath);
    const err = await runChunked(folderPath, list, (c) =>
      born
        ? ["restore", "--staged", "--", ...c]
        : ["reset", "--quiet", "--", ...c]
    );
    return err ?? ok(`Unstaged ${files(list.length)}`);
  });
}

/**
 * Discards working-tree changes. Tracked files are restored from the index
 * (staged changes are kept); untracked files are **deleted** — only paths that
 * `git ls-files --others --exclude-standard` lists exactly (never ignored
 * files, never directories). A conflicted file is refused by git (`conflict`).
 */
export async function discardFiles(folderPath: string, paths: string[]): Promise<GitWriteResult> {
  const list = normalizeWritePaths(paths);
  return writeOp(folderPath, "discard", async () => {
    if (list.length === 0) return fail("nothing", "No files selected");

    let othersRaw = "";
    for (const c of chunk(list)) {
      const r = await run(folderPath, [
        "ls-files",
        "-z",
        "--others",
        "--exclude-standard",
        "--",
        ...c,
      ]);
      if (!succeeded(r)) return failure(r);
      othersRaw += r.stdout;
    }
    const { untracked, tracked } = untrackedSubset(list, othersRaw);

    // Intent-to-add files (`git add -N`) are in the index as an empty blob:
    // `restore --worktree` would wipe their content. Refuse rather than guess.
    if (tracked.length > 0) {
      let itaRaw = "";
      for (const c of chunk(tracked)) {
        const r = await run(folderPath, [
          "diff",
          "-z",
          "--name-only",
          "--relative",
          "--diff-filter=A",
          "--",
          ...c,
        ]);
        if (!succeeded(r)) return failure(r);
        itaRaw += r.stdout;
      }
      const ita = splitNul(itaRaw);
      if (ita.length > 0) {
        return fail(
          "invalid",
          `Can't discard intent-to-add file${ita.length === 1 ? "" : "s"} (git add -N): ${ita.join(", ")}. Stage it, or remove it with git rm --cached.`
        );
      }
    }

    if (tracked.length > 0) {
      const err = await runChunked(folderPath, tracked, (c) => [
        "restore",
        "--worktree",
        "--",
        ...c,
      ]);
      if (err) return err;
    }

    const root = path.resolve(folderPath);
    for (const rel of untracked) {
      const abs = path.resolve(root, rel);
      if (!abs.startsWith(root + path.sep)) {
        throw new Error(`Refusing to delete outside the project: ${rel}`);
      }
      const st = await fs.promises.lstat(abs);
      if (!st.isFile() && !st.isSymbolicLink()) {
        return fail("invalid", `Not a file: ${rel}`);
      }
      await fs.promises.unlink(abs);
    }

    const parts: string[] = [];
    if (tracked.length) parts.push(`restored ${files(tracked.length)}`);
    if (untracked.length) parts.push(`deleted ${files(untracked.length)}`);
    const s = parts.join(", ");
    return ok(s.charAt(0).toUpperCase() + s.slice(1));
  });
}

/**
 * Commits the index (or, with `all`, first stages every modified/deleted
 * tracked file inside the project). Refuses an empty message (`invalid`),
 * nothing to commit (`nothing`), unresolved conflicts (`conflict`) and — when
 * the project is a subfolder and no merge is in progress — staged files
 * outside the project (`invalid`), which the Repo panel cannot show.
 */
export async function commit(
  folderPath: string,
  message: string,
  options: GitCommitOptions = {}
): Promise<GitWriteResult> {
  return writeOp(folderPath, "commit", async () => {
    const msgErr = commitMessageError(message);
    if (msgErr) return fail("invalid", msgErr);

    // Check for staged files outside the project *before* "Commit all"
    // stages anything (it only adds files inside the project), so a refusal
    // leaves the index untouched.
    const merging = await mergeInProgress(folderPath);
    if (!merging) {
      const prefix = await run(folderPath, ["rev-parse", "--show-prefix"]);
      if (!succeeded(prefix)) return failure(prefix);
      const staged = await run(folderPath, [
        "diff",
        "--cached",
        "--name-only",
        "--no-renames",
        // Repo-root paths even when the user sets diff.relative=true.
        "--no-relative",
        "-z",
      ]);
      if (!succeeded(staged)) return failure(staged);
      const outside = stagedOutsideProject(prefix.stdout.trim(), splitNul(staged.stdout));
      if (outside.length > 0) {
        return fail(
          "invalid",
          `Files outside the project are staged (${outside.slice(0, 3).join(", ")}${outside.length > 3 ? ", …" : ""}); unstage them first`
        );
      }
    }

    // "Commit all" stages tracked changes itself; snapshot the index first so
    // a failed commit (hook rejection, timeout, …) doesn't leave files staged
    // that the user never staged. write-tree fails with unmerged entries —
    // then there is no snapshot and nothing is restored.
    // Refuse while any path is unmerged (repo-wide): `add --update` below
    // would stage the conflicted files — markers and all — marking them
    // resolved. Checked here, not trusted from the renderer's last GitInfo,
    // which can be stale (watcher debounce, a terminal stash pop, …).
    const unmerged = await run(folderPath, [
      "diff",
      "--name-only",
      "--diff-filter=U",
      "--no-relative",
      "-z",
    ]);
    if (!succeeded(unmerged)) return failure(unmerged);
    const conflicted = splitNul(unmerged.stdout);
    if (conflicted.length > 0) {
      return fail(
        "conflict",
        `Resolve the conflicts first (${conflicted.slice(0, 3).join(", ")}${conflicted.length > 3 ? ", …" : ""})`
      );
    }

    let indexSnapshot: string | null = null;
    const restoreIndex = async () => {
      if (indexSnapshot) await run(folderPath, ["read-tree", indexSnapshot]);
    };
    if (options?.all) {
      const tree = await run(folderPath, ["write-tree"]);
      indexSnapshot = succeeded(tree) ? tree.stdout.trim() || null : null;
      const r = await run(folderPath, ["add", "--update", "--", "."]);
      // No tracked files in the project yet (e.g. unborn branch): git says
      // the pathspec matched nothing — then there is simply nothing to add.
      if (!succeeded(r) && !/did not match any file/.test(r.stderr)) {
        await restoreIndex();
        return failure(r);
      }
    }

    const r = await run(folderPath, ["commit", "--file=-", "--cleanup=whitespace"], {
      input: message,
      slow: true,
    });
    if (!succeeded(r)) {
      await restoreIndex();
      return failure(r);
    }
    const head = await run(folderPath, ["log", "-1", "--format=%h %s"]);
    return ok(
      succeeded(head) && head.stdout.trim()
        ? `Committed ${head.stdout.trim()}`
        : "Committed"
    );
  });
}

/** Fetches (with `--prune`) from the upstream remote / only remote / origin. */
export async function fetch(folderPath: string): Promise<GitWriteResult> {
  return writeOp(folderPath, "fetch", async () => {
    const branch = await currentBranch(folderPath);
    const upstreamRemote = branch
      ? await configValue(folderPath, `branch.${branch}.remote`)
      : null;
    const remote = pickRemote(upstreamRemote, await remoteNames(folderPath));
    if (!remote) return fail("invalid", "No remote is configured");
    const r = await run(
      folderPath,
      ["fetch", "--prune", "--progress", "--", remote],
      { network: true },
      await networkEnv(folderPath)
    );
    if (!succeeded(r)) return failure(r);
    return ok(`Fetched from ${remote}`);
  });
}

/**
 * Pulls the upstream with a merge (`--no-rebase --ff --no-edit`: never
 * rebases implicitly, overriding `pull.rebase`/`pull.ff=only`). Conflicts are
 * reported as `conflict` (the merge is left in progress — see
 * `abortMerge`); local changes that would be overwritten as `dirty`.
 */
export async function pull(folderPath: string): Promise<GitWriteResult> {
  return writeOp(folderPath, "pull", async () => {
    const branch = await currentBranch(folderPath);
    if (!branch) return fail("invalid", "Not on a branch (detached HEAD)");
    if (await mergeInProgress(folderPath)) {
      return fail("conflict", "A merge is in progress; commit or abort it first");
    }
    const upstreamRemote = await configValue(folderPath, `branch.${branch}.remote`);
    const upstreamMerge = await configValue(folderPath, `branch.${branch}.merge`);
    if (!upstreamRemote || !upstreamMerge) {
      return fail("invalid", `Branch '${branch}' has no upstream; push it first`);
    }
    const r = await run(
      folderPath,
      ["pull", "--no-rebase", "--ff", "--no-edit", "--progress"],
      { network: true },
      await networkEnv(folderPath)
    );
    if (!succeeded(r)) return failure(r);
    const target = `${upstreamRemote}/${upstreamMerge.replace(/^refs\/heads\//, "")}`;
    return ok(pullSummary(r.stdout, target));
  });
}

/**
 * Pushes the current branch to its upstream (explicit refspec), or — first
 * push with exactly one remote — sets the upstream. Refuses when behind the
 * upstream as of the last fetch (`rejected`, pull first); a server-side
 * rejection is also `rejected`. Never `--force`.
 */
export async function push(folderPath: string): Promise<GitWriteResult> {
  return writeOp(folderPath, "push", async () => {
    const branch = await currentBranch(folderPath);
    const unborn = !(await hasHead(folderPath));
    const upstreamRemote = branch
      ? await configValue(folderPath, `branch.${branch}.remote`)
      : null;
    const upstreamMerge = branch
      ? await configValue(folderPath, `branch.${branch}.merge`)
      : null;
    let behind: number | null = null;
    if (branch && !unborn && upstreamRemote && upstreamMerge) {
      const r = await run(folderPath, ["rev-list", "--count", "HEAD..@{upstream}"]);
      // Fails when the upstream ref is gone; the push will recreate it.
      if (succeeded(r)) behind = Number(r.stdout.trim()) || 0;
    }
    const plan = planPush({
      branch,
      unborn,
      upstreamRemote,
      upstreamMerge,
      remotes: await remoteNames(folderPath),
      behind,
    });
    if ("result" in plan) return plan.result;

    const r = await run(folderPath, plan.args, { network: true }, await networkEnv(folderPath));
    if (!succeeded(r)) return failure(r);
    if (pushWasNoop(r.stdout)) return ok("Already up to date");
    return ok(
      plan.setUpstream
        ? `Pushed ${branch} to ${plan.target} (upstream set)`
        : `Pushed ${branch} to ${plan.target}`
    );
  });
}

/**
 * Switches to an existing local branch. Git refuses when local changes would
 * be overwritten (`dirty`) or during a merge (`conflict`); its message is
 * surfaced. No `--force`, no remote-branch guessing.
 */
export async function switchBranch(folderPath: string, name: string): Promise<GitWriteResult> {
  return writeOp(folderPath, "switch", async () => {
    const bad = await checkBranchName(folderPath, name);
    if (bad) return bad;
    if (!(await branchExists(folderPath, name))) {
      return fail("invalid", `Branch '${name}' does not exist`);
    }
    if ((await currentBranch(folderPath)) === name) {
      return fail("nothing", `Already on '${name}'`);
    }
    const r = await run(folderPath, ["switch", "--no-guess", name], { slow: true });
    if (!succeeded(r)) return failure(r);
    return ok(`Switched to branch '${name}'`);
  });
}

/**
 * Creates a branch at HEAD, optionally switching to it. On an unborn branch
 * only create-and-switch is possible (there is no commit to point at).
 */
export async function createBranch(
  folderPath: string,
  name: string,
  options: GitCreateBranchOptions = {}
): Promise<GitWriteResult> {
  return writeOp(folderPath, "create-branch", async () => {
    const bad = await checkBranchName(folderPath, name);
    if (bad) return bad;
    if (await branchExists(folderPath, name)) {
      return fail("invalid", `A branch named '${name}' already exists`);
    }
    const doSwitch = !!options?.switch;
    if (!doSwitch && !(await hasHead(folderPath))) {
      return fail("invalid", "The current branch has no commits yet; create the branch with “switch to it”");
    }
    const r = await run(
      folderPath,
      doSwitch ? ["switch", "--no-guess", "-c", name] : ["branch", "--no-track", name]
    );
    if (!succeeded(r)) return failure(r);
    return ok(
      doSwitch ? `Created and switched to branch '${name}'` : `Created branch '${name}'`
    );
  });
}

/** Aborts an in-progress merge (`git merge --abort`); `nothing` when none. */
export async function abortMerge(folderPath: string): Promise<GitWriteResult> {
  return writeOp(folderPath, "merge-abort", async () => {
    if (!(await mergeInProgress(folderPath))) {
      return fail("nothing", "No merge in progress");
    }
    const r = await run(folderPath, ["merge", "--abort"], { slow: true });
    if (!succeeded(r)) return failure(r);
    return ok("Merge aborted");
  });
}
