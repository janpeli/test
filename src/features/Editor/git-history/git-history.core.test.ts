import { describe, expect, it } from "vitest";
import {
  WORKTREE,
  applyReplace,
  commitDiffSides,
  defaultSelection,
  hasWorktreeChanges,
  keepSelectionAfterReload,
  minimalReplace,
  readSideBySide,
  shouldShowWorktree,
  writeSideBySide,
} from "./git-history.core";

describe("commitDiffSides", () => {
  it("diffs the parent against the commit at the commit's path", () => {
    expect(commitDiffSides("abc123", { path: "a/x.yaml" }, "b/x.yaml")).toEqual({
      original: { rev: "abc123^", path: "a/x.yaml" },
      modified: { rev: "abc123", path: "a/x.yaml" },
    });
  });

  it("uses the pre-rename path on the original side", () => {
    expect(
      commitDiffSides("abc123", { path: "new.yaml", oldPath: "old.yaml" }, "new.yaml")
    ).toEqual({
      original: { rev: "abc123^", path: "old.yaml" },
      modified: { rev: "abc123", path: "new.yaml" },
    });
  });

  it("falls back to the file id for an unknown commit", () => {
    expect(commitDiffSides("abc123", undefined, "f.yaml")).toEqual({
      original: { rev: "abc123^", path: "f.yaml" },
      modified: { rev: "abc123", path: "f.yaml" },
    });
  });
});

describe("hasWorktreeChanges / shouldShowWorktree / defaultSelection", () => {
  it("detects changes against HEAD", () => {
    expect(hasWorktreeChanges(undefined, "x")).toBe(false); // not loaded
    expect(hasWorktreeChanges(null, "")).toBe(true); // untracked / new
    expect(hasWorktreeChanges("x", "x")).toBe(false);
    expect(hasWorktreeChanges("x", "y")).toBe(true);
  });

  it("shows the entry only in a repo, and keeps it while selected", () => {
    expect(shouldShowWorktree({ isRepo: false, hasChanges: true, selected: true })).toBe(false);
    expect(shouldShowWorktree({ isRepo: true, hasChanges: true, selected: false })).toBe(true);
    expect(shouldShowWorktree({ isRepo: true, hasChanges: false, selected: true })).toBe(true);
    expect(shouldShowWorktree({ isRepo: true, hasChanges: false, selected: false })).toBe(false);
  });

  it("defaults to the worktree when changed, else the newest commit", () => {
    const commits = [{ hash: "new" }, { hash: "old" }];
    expect(defaultSelection(true, true, commits)).toBe(WORKTREE);
    expect(defaultSelection(false, true, commits)).toBe("new");
    expect(defaultSelection(true, false, commits)).toBe("new");
    expect(defaultSelection(false, true, [])).toBeUndefined();
  });
});

describe("minimalReplace", () => {
  const roundTrip = (a: string, b: string) => {
    const r = minimalReplace(a, b);
    expect(r).not.toBeNull();
    expect(applyReplace(a, r!)).toBe(b);
    return r!;
  };

  it("returns null for equal texts", () => {
    expect(minimalReplace("abc", "abc")).toBeNull();
  });

  it("replaces only the changed middle", () => {
    expect(roundTrip("hello world", "hello brave world")).toEqual({
      start: 6,
      end: 6,
      text: "brave ",
    });
    expect(roundTrip("abcdef", "abXef")).toEqual({ start: 2, end: 4, text: "X" });
  });

  it("handles appends, deletes and full replacement", () => {
    roundTrip("abc", "abcd");
    roundTrip("abcd", "abc");
    roundTrip("", "new");
    roundTrip("old", "");
    roundTrip("aaa", "aa");
    roundTrip("abc", "xyz");
  });

  it("never splits surrogate pairs or CRLF", () => {
    const r1 = roundTrip("a😀", "a😁");
    expect(r1.start).toBe(1);
    const r2 = roundTrip("x\r\ny", "x\ny");
    expect(r2.start).toBeLessThanOrEqual(1);
    const r3 = roundTrip("😀b", "🨀b");
    expect(r3.end).toBe(2);
  });
});

describe("side-by-side preference", () => {
  it("defaults to side-by-side and round-trips through storage", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    };
    expect(readSideBySide(storage)).toBe(true);
    writeSideBySide(storage, false);
    expect(readSideBySide(storage)).toBe(false);
    writeSideBySide(storage, true);
    expect(readSideBySide(storage)).toBe(true);
  });

  it("tolerates missing or throwing storage", () => {
    expect(readSideBySide(undefined)).toBe(true);
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readSideBySide(broken)).toBe(true);
    expect(() => writeSideBySide(broken, false)).not.toThrow();
  });
});

describe("keepSelectionAfterReload", () => {
  const c = (...hashes: string[]) => hashes.map((hash) => ({ hash }));

  it("keeps anything on the first load", () => {
    expect(
      keepSelectionAfterReload({
        selection: "zzz",
        prev: undefined,
        next: { commits: c("a"), head: "x" },
        liveContent: "x",
      })
    ).toBe(true);
  });

  it("drops a hash that vanished from the list, keeps explicit unlisted ones", () => {
    const base = { liveContent: "", next: { commits: c("b", "c"), head: "" } };
    expect(
      keepSelectionAfterReload({ ...base, selection: "a", prev: { commits: c("a", "c"), head: "" } })
    ).toBe(false);
    expect(
      keepSelectionAfterReload({ ...base, selection: "c", prev: { commits: c("a", "c"), head: "" } })
    ).toBe(true);
    expect(
      keepSelectionAfterReload({ ...base, selection: "zzz", prev: { commits: c("a", "c"), head: "" } })
    ).toBe(true);
  });

  it("drops WORKTREE once its changes were committed", () => {
    const prev = { commits: c("a"), head: "old" };
    expect(
      keepSelectionAfterReload({
        selection: WORKTREE,
        prev,
        next: { commits: c("b", "a"), head: "new" },
        liveContent: "new",
      })
    ).toBe(false);
    // HEAD moved but changes remain.
    expect(
      keepSelectionAfterReload({
        selection: WORKTREE,
        prev,
        next: { commits: c("b", "a"), head: "new" },
        liveContent: "newer",
      })
    ).toBe(true);
    // HEAD unchanged (e.g. a save refresh) with no changes: keep.
    expect(
      keepSelectionAfterReload({
        selection: WORKTREE,
        prev,
        next: { commits: c("a"), head: "old" },
        liveContent: "old",
      })
    ).toBe(true);
  });
});
