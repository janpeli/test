import { describe, expect, it } from "vitest";
import {
  BATCH_SSH_COMMAND,
  assertValidWritePath,
  branchNameError,
  buildWriteEnv,
  chunk,
  classifyGitError,
  cleanGitMessage,
  commitMessageError,
  normalizeWritePaths,
  pickRemote,
  planPush,
  pullSummary,
  pushWasNoop,
  stagedOutsideProject,
  toFailure,
  untrackedSubset,
  type PushState,
} from "./git-write.core";

// Real git 2.56 output captured in throwaway repos (LC_ALL=C).
const MSG = {
  nothingToCommit: `On branch main
Your branch is up to date with 'origin/main'.

nothing to commit, working tree clean`,
  noChangesAdded: `On branch main
Changes not staged for commit:
  (use "git add <file>..." to update what will be committed)
	modified:   f.txt

no changes added to commit (use "git add" and/or "git commit -a")`,
  pushFetchFirst: `To ../remote.git
 ! [rejected]        main -> main (fetch first)
error: failed to push some refs to '../remote.git'
hint: Updates were rejected because the remote contains work that you do not
hint: have locally. This is usually caused by another repository pushing to
hint: 'git pull' before pushing again.`,
  pushPorcelainRejected: `To ../remote.git
!\trefs/heads/main:refs/heads/main\t[rejected] (fetch first)
Done
error: failed to push some refs to '../remote.git'`,
  pullConflict: `From ../remote
   7006e7c..59d1f37  main       -> origin/main
Auto-merging f.txt
CONFLICT (content): Merge conflict in f.txt
Automatic merge failed; fix conflicts and then commit the result.`,
  commitUnmerged: `error: Committing is not possible because you have unmerged files.
hint: Fix them up in the work tree, and then use 'git add/rm <file>'
hint: as appropriate to mark resolution and make a commit.
fatal: Exiting because of an unresolved conflict.
U\tf.txt`,
  switchMerging: `fatal: cannot switch branch while merging
Consider "git merge --quit" or "git worktree add".`,
  restoreUnmerged: `error: path 'f.txt' is unmerged`,
  noMergeToAbort: `fatal: There is no merge to abort (MERGE_HEAD missing).`,
  switchDirty: `error: Your local changes to the following files would be overwritten by checkout:
\tf.txt
Please commit your changes or stash them before you switch branches.
Aborting`,
  pullDirty: `error: Your local changes to the following files would be overwritten by merge:
\tf.txt
Please commit your changes or stash them before you merge.
Aborting
Merge with strategy ort failed.`,
  switchUntracked: `error: The following untracked working tree files would be overwritten by checkout:
\tnewf
Please move or remove them before you switch branches.
Aborting`,
  badBranch: `fatal: 'a..b' is not a valid branch name`,
  branchExists: `fatal: a branch named 'other' already exists`,
  invalidRef: `fatal: invalid reference: nope`,
  pathspecRestore: `error: pathspec 'nothere' did not match any file(s) known to git`,
  pathspecAdd: `fatal: pathspec 'nothere' did not match any files`,
  noPushDestination: `fatal: No configured push destination.
Either specify the URL from the command-line or configure a remote repository using`,
  missingRepo: `fatal: '../nonexistent.git' does not appear to be a git repository
fatal: Could not read from remote repository.

Please make sure you have the correct access rights
and the repository exists.`,
  httpsRefused: `fatal: unable to access 'https://127.0.0.1:1/x.git/': Failed to connect to 127.0.0.1 port 1 after 0 ms: Couldn't connect to server`,
  dns: `fatal: unable to access 'https://nonexistent.invalid/x.git/': Could not resolve host: nonexistent.invalid`,
  sshRefused: `ssh: connect to host 127.0.0.1 port 22: Connection refused\r
fatal: Could not read from remote repository.

Please make sure you have the correct access rights
and the repository exists.`,
  httpsNoPrompt: `fatal: could not read Username for 'https://github.com': terminal prompts disabled`,
  httpsNoInteractive: `fatal: unable to get password from user`,
  sshRepoNotFound: `ERROR: Repository not found.
fatal: Could not read from remote repository.

Please make sure you have the correct access rights
and the repository exists.`,
  sshPublickey: `git@github.com: Permission denied (publickey).
fatal: Could not read from remote repository.`,
  hostKey: `Host key verification failed.
fatal: Could not read from remote repository.`,
  http403: `remote: Permission to x/y.git denied to someone.
fatal: unable to access 'https://github.com/x/y.git/': The requested URL returned error: 403`,
  unbornResolve: `fatal: could not resolve 'HEAD'`,
  emptyMessage: `Aborting commit due to empty commit message.`,
  identity: `Author identity unknown

*** Please tell me who you are.

fatal: no email was given and auto-detection is disabled`,
  indexLock: `fatal: Unable to create '/r/.git/index.lock': File exists.`,
};

describe("classifyGitError (real git messages)", () => {
  const cases: [keyof typeof MSG, string][] = [
    ["nothingToCommit", "nothing"],
    ["noChangesAdded", "nothing"],
    ["noMergeToAbort", "nothing"],
    ["pushFetchFirst", "rejected"],
    ["pushPorcelainRejected", "rejected"],
    ["pullConflict", "conflict"],
    ["commitUnmerged", "conflict"],
    ["switchMerging", "conflict"],
    ["restoreUnmerged", "conflict"],
    ["switchDirty", "dirty"],
    ["pullDirty", "dirty"],
    ["switchUntracked", "dirty"],
    ["badBranch", "invalid"],
    ["branchExists", "invalid"],
    ["invalidRef", "invalid"],
    ["pathspecRestore", "invalid"],
    ["pathspecAdd", "invalid"],
    ["noPushDestination", "invalid"],
    ["missingRepo", "invalid"],
    ["emptyMessage", "invalid"],
    ["httpsRefused", "network"],
    ["dns", "network"],
    ["sshRefused", "network"],
    ["httpsNoPrompt", "auth"],
    ["httpsNoInteractive", "auth"],
    ["sshRepoNotFound", "auth"],
    ["sshPublickey", "auth"],
    ["hostKey", "auth"],
    ["http403", "auth"],
    ["unbornResolve", "error"],
    ["identity", "error"],
    ["indexLock", "error"],
  ];
  it.each(cases)("%s -> %s", (key, kind) => {
    expect(classifyGitError(MSG[key])).toBe(kind);
  });
});

describe("cleanGitMessage", () => {
  it("drops hints, strips prefixes and blank lines", () => {
    expect(cleanGitMessage(MSG.commitUnmerged)).toBe(
      "Committing is not possible because you have unmerged files.\nExiting because of an unresolved conflict.\nU\tf.txt"
    );
  });
  it("keeps CRLF-terminated lines (ssh)", () => {
    expect(cleanGitMessage(MSG.sshRefused).split("\n")[0]).toBe(
      "ssh: connect to host 127.0.0.1 port 22: Connection refused"
    );
  });
  it("drops progress redraws and porcelain Done", () => {
    const raw =
      "remote: Enumerating objects: 3, done.\nReceiving objects:  50% (1/2)\rReceiving objects: 100% (2/2), done.\nDone\nfatal: boom\n";
    expect(cleanGitMessage(raw)).toBe("boom");
  });
  it("caps the length", () => {
    expect(cleanGitMessage("x".repeat(50), 10)).toHaveLength(10);
  });
  it("toFailure falls back when output is empty", () => {
    expect(toFailure("")).toEqual({ ok: false, kind: "error", message: "Git command failed" });
  });
});

describe("buildWriteEnv", () => {
  const base = {
    HOME: "/home/u",
    PATH: "/usr/bin",
    SSH_AUTH_SOCK: "/tmp/agent",
    GIT_DIR: "/evil",
    git_index_file: "/evil",
    GIT_ASKPASS: "/usr/bin/ksshaskpass",
    EDITOR: "vim",
    PAGER: "less",
    LANG: "de_DE.UTF-8",
    LC_MESSAGES: "de_DE.UTF-8",
    LANGUAGE: "de",
    UNDEF: undefined,
  };
  it("keeps HOME/PATH/agent, drops GIT_* and editor/locale vars, forces non-interactive", () => {
    const env = buildWriteEnv(base);
    expect(env.HOME).toBe("/home/u");
    expect(env.PATH).toBe("/usr/bin");
    expect(env.SSH_AUTH_SOCK).toBe("/tmp/agent");
    for (const k of ["GIT_DIR", "git_index_file", "GIT_ASKPASS", "EDITOR", "PAGER", "LANG", "LC_MESSAGES", "LANGUAGE", "UNDEF"]) {
      expect(env).not.toHaveProperty(k);
    }
    expect(env).toMatchObject({
      LC_ALL: "C",
      GIT_TERMINAL_PROMPT: "0",
      GIT_EDITOR: ":",
      GIT_MERGE_AUTOEDIT: "no",
      GIT_SSH_COMMAND: BATCH_SSH_COMMAND,
    });
  });
  it("respects the user's GIT_SSH_COMMAND / GIT_SSH", () => {
    expect(buildWriteEnv({ GIT_SSH_COMMAND: "ssh -i k" }).GIT_SSH_COMMAND).toBe("ssh -i k");
    const env = buildWriteEnv({ GIT_SSH: "plink" });
    expect(env.GIT_SSH).toBe("plink");
    expect(env).not.toHaveProperty("GIT_SSH_COMMAND");
  });
  it("does not override a configured core.sshCommand", () => {
    expect(buildWriteEnv({}, { sshCommandConfigured: true })).not.toHaveProperty("GIT_SSH_COMMAND");
  });
});

describe("path validation", () => {
  it("accepts normal project-relative paths", () => {
    for (const p of ["a.yaml", "m/b.yaml", "ünï cödé.txt", "star*.txt", ".gitignore"]) {
      expect(() => assertValidWritePath(p)).not.toThrow();
    }
  });
  it("rejects unsafe/unnormalized paths", () => {
    for (const p of ["", "../x", "a/../b", "/abs", "\\abs", "C:x", "-rf", "a/./b", "./a", "a//b", "a/", "a\0b", "a\nb"]) {
      expect(() => assertValidWritePath(p), p).toThrow();
    }
  });
  it("normalizeWritePaths de-dupes and validates", () => {
    expect(normalizeWritePaths(["a", "b", "a"])).toEqual(["a", "b"]);
    expect(() => normalizeWritePaths(["a", "../b"])).toThrow();
    expect(() => normalizeWritePaths("a" as unknown as string[])).toThrow();
  });
  it("chunk splits", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 2)).toEqual([]);
  });
});

describe("branchNameError", () => {
  it("accepts valid names", () => {
    for (const n of ["main", "feature/x", "fix-1.2", "a_b", "ünï"]) {
      expect(branchNameError(n), n).toBeNull();
    }
  });
  it("rejects invalid names", () => {
    for (const n of ["", "  ", "-x", "HEAD", "@", "@{-1}", "a@{u}", "a..b", "a b", "a~1", "a^", "a:b", "a?", "a*", "a[b", "a\\b", "/a", "a/", "a//b", "a.", ".a", "a/.b", "x.lock", "a/x.lock/b", "a\u0007"]) {
      expect(branchNameError(n), JSON.stringify(n)).not.toBeNull();
    }
  });
});

describe("commitMessageError", () => {
  it("rejects empty/whitespace and NUL", () => {
    expect(commitMessageError("")).not.toBeNull();
    expect(commitMessageError(" \n\t")).not.toBeNull();
    expect(commitMessageError("a\0b")).not.toBeNull();
    expect(commitMessageError("ok")).toBeNull();
  });
});

describe("pickRemote", () => {
  it("prefers upstream, then single, then origin", () => {
    expect(pickRemote("up", ["origin", "up"])).toBe("up");
    expect(pickRemote(".", ["one"])).toBe("one");
    expect(pickRemote(null, ["one"])).toBe("one");
    expect(pickRemote(null, ["a", "origin"])).toBe("origin");
    expect(pickRemote(null, ["a", "b"])).toBeNull();
    expect(pickRemote(null, [])).toBeNull();
    expect(pickRemote("gone", ["a", "b"])).toBeNull();
  });
});

describe("planPush", () => {
  const base: PushState = {
    branch: "main",
    unborn: false,
    upstreamRemote: "origin",
    upstreamMerge: "refs/heads/main",
    remotes: ["origin"],
    behind: 0,
  };
  it("pushes to the upstream with an explicit refspec", () => {
    expect(planPush(base)).toEqual({
      args: ["push", "--porcelain", "--progress", "origin", "refs/heads/main:refs/heads/main"],
      target: "origin/main",
      setUpstream: false,
    });
  });
  it("handles a differently named upstream", () => {
    const p = planPush({ ...base, branch: "local", upstreamMerge: "refs/heads/remote-name" });
    expect(p).toMatchObject({ args: ["push", "--porcelain", "--progress", "origin", "refs/heads/local:refs/heads/remote-name"] });
  });
  it("refuses when behind", () => {
    expect(planPush({ ...base, behind: 2 })).toMatchObject({ result: { ok: false, kind: "rejected" } });
  });
  it("pushes when behind is unknown (upstream gone)", () => {
    expect(planPush({ ...base, behind: null })).toHaveProperty("args");
  });
  it("sets upstream on first push with exactly one remote", () => {
    expect(planPush({ ...base, upstreamRemote: null, upstreamMerge: null, remotes: ["up"] })).toEqual({
      args: ["push", "--porcelain", "--progress", "--set-upstream", "up", "refs/heads/main:refs/heads/main"],
      target: "up/main",
      setUpstream: true,
    });
  });
  it("refuses ambiguous / missing remotes, detached, unborn, local upstream", () => {
    const none = { ...base, upstreamRemote: null, upstreamMerge: null };
    expect(planPush({ ...none, remotes: [] })).toMatchObject({ result: { kind: "invalid" } });
    expect(planPush({ ...none, remotes: ["a", "b"] })).toMatchObject({ result: { kind: "invalid" } });
    expect(planPush({ ...base, branch: null })).toMatchObject({ result: { kind: "invalid" } });
    expect(planPush({ ...base, unborn: true })).toMatchObject({ result: { kind: "nothing" } });
    expect(planPush({ ...base, upstreamRemote: "." })).toMatchObject({ result: { kind: "invalid" } });
  });
  it("never forces", () => {
    const p = planPush(base);
    expect("args" in p && p.args.some((a) => /force|^-f$|^\+/.test(a))).toBe(false);
  });
});

describe("untrackedSubset", () => {
  it("only exact matches are untracked", () => {
    const ls = "u.txt\0sub/u2.txt\0";
    expect(untrackedSubset(["u.txt", "sub", "f.txt"], ls)).toEqual({
      untracked: ["u.txt"],
      tracked: ["sub", "f.txt"],
    });
  });
});

describe("stagedOutsideProject", () => {
  it("is empty at the repo root", () => {
    expect(stagedOutsideProject("", ["a", "b/c"])).toEqual([]);
  });
  it("lists staged paths outside the prefix", () => {
    expect(stagedOutsideProject("proj/", ["proj/a", "outside.txt", "project2/x"])).toEqual([
      "outside.txt",
      "project2/x",
    ]);
  });
});

describe("push/pull summaries", () => {
  it("pushWasNoop", () => {
    expect(pushWasNoop("To ../r.git\n=\trefs/heads/main:refs/heads/main\t[up to date]\nDone\n")).toBe(true);
    expect(pushWasNoop("To ../r.git\n \trefs/heads/main:refs/heads/main\ta..b\nDone\n")).toBe(false);
    expect(pushWasNoop("")).toBe(false);
  });
  it("pullSummary", () => {
    expect(pullSummary("Already up to date.\n", "origin/main")).toBe("Already up to date");
    expect(pullSummary("Updating a..b\nFast-forward\n f | 1 +\n", "origin/main")).toBe("Fast-forwarded to origin/main");
    expect(pullSummary("Merge made by the 'ort' strategy.\n", "origin/main")).toBe("Merged origin/main");
  });
});
