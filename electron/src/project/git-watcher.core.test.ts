import { describe, it, expect } from "vitest";
import { isRelevantGitEvent, parseGitDirs } from "./git-watcher.core";

describe("isRelevantGitEvent", () => {
  it("accepts top-level state files and refs", () => {
    for (const f of ["HEAD", "index", "packed-refs", "FETCH_HEAD", "MERGE_HEAD", "refs/heads/main", "refs\\heads\\main"])
      expect(isRelevantGitEvent(f)).toBe(true);
  });
  it("ignores locks and objects", () => {
    for (const f of ["index.lock", "refs/heads/main.lock", "HEAD.lock", "objects/ab/cdef", "objects", "logs/HEAD"])
      expect(isRelevantGitEvent(f)).toBe(false);
  });
  it("treats missing filename as relevant", () => {
    expect(isRelevantGitEvent(null)).toBe(true);
    expect(isRelevantGitEvent("")).toBe(true);
  });
});

describe("parseGitDirs", () => {
  const resolve = (p: string) => (p.startsWith("/") ? p : "/repo/" + p);
  it("plain repo", () => {
    expect(parseGitDirs("/repo/.git\n.git\n", resolve)).toEqual({ gitDir: "/repo/.git", commonDir: "/repo/.git" });
  });
  it("worktree", () => {
    expect(parseGitDirs("/repo/.git/worktrees/w\n/repo/.git\n", resolve)).toEqual({
      gitDir: "/repo/.git/worktrees/w",
      commonDir: "/repo/.git",
    });
  });
  it("empty", () => expect(parseGitDirs("", resolve)).toBeNull());
});
