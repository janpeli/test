import { describe, expect, it } from "vitest";
import {
  WORKTREE,
  applyReplace,
  commitDiffSides,
  defaultSelection,
  hasWorktreeChanges,
  keepSelectionAfterReload,
  minimalReplace,
  previewKindFor,
  readHistoryView,
  COMPARE_SIDE_BY_SIDE_KEY,
  readSideBySide,
  resolveHistoryView,
  restoreState,
  shouldShowWorktree,
  writeHistoryView,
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

  it("keeps COMPARE's preference separate from HISTORY's", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    };
    writeSideBySide(storage, false, COMPARE_SIDE_BY_SIDE_KEY);
    expect(readSideBySide(storage, COMPARE_SIDE_BY_SIDE_KEY)).toBe(false);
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

describe("history view mode", () => {
  const memory = () => {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
    };
  };

  it("defaults to text and round-trips a stored mode", () => {
    const s = memory();
    expect(readHistoryView(s)).toBe("text");
    writeHistoryView(s, "fields");
    expect(readHistoryView(s)).toBe("fields");
    expect(readHistoryView(undefined)).toBe("text");
  });

  it("ignores unknown stored values and storage failures", () => {
    expect(readHistoryView({ getItem: () => "bogus" })).toBe("text");
    expect(
      readHistoryView({
        getItem: () => {
          throw new Error("denied");
        },
      })
    ).toBe("text");
    expect(() =>
      writeHistoryView(
        {
          setItem: () => {
            throw new Error("full");
          },
        },
        "fields"
      )
    ).not.toThrow();
  });

  it("resolves the shown mode with fallback notes", () => {
    expect(resolveHistoryView("text", {})).toEqual({ mode: "text" });
    expect(resolveHistoryView("fields", { fields: { supported: true } })).toEqual({
      mode: "fields",
    });
    // Unsupported (not an object file): silent fallback, switch shows it disabled.
    expect(resolveHistoryView("fields", { fields: { supported: false } })).toEqual({
      mode: "text",
    });
    expect(resolveHistoryView("fields", {})).toEqual({ mode: "text" });
    expect(
      resolveHistoryView("fields", {
        fields: { supported: true, unavailableReason: "Not valid YAML" },
      })
    ).toEqual({ mode: "text", note: "Not valid YAML" });
  });
});

describe("preview mode", () => {
  it("round-trips the preview preference", () => {
    const m = new Map<string, string>();
    const s = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
    };
    writeHistoryView(s, "preview");
    expect(readHistoryView(s)).toBe("preview");
  });

  it("picks the preview kind from the file's editor modes", () => {
    expect(previewKindFor(undefined, 0)).toBeUndefined();
    expect(previewKindFor(["SOURCE", "DRAWIO"], 0)).toBe("drawio");
    expect(previewKindFor(["SOURCE", "CANVAS"], 0)).toBe("canvas");
    expect(previewKindFor(["SOURCE", "MARKDOWN"], 0)).toBe("markdown");
    expect(previewKindFor(["SOURCE", "FORM", "PRODUCT"], 2)).toBe("product");
    // PRODUCT mode without any product, or a plain object/SQL file: none.
    expect(previewKindFor(["SOURCE", "FORM", "PRODUCT"], 0)).toBeUndefined();
    expect(previewKindFor(["SOURCE", "FORM"], 3)).toBeUndefined();
  });

  it("falls back to text with a note when preview can't be shown", () => {
    expect(
      resolveHistoryView("preview", { preview: { supported: true } })
    ).toEqual({ mode: "preview" });
    expect(
      resolveHistoryView("preview", { preview: { supported: false } })
    ).toEqual({ mode: "text" });
    expect(
      resolveHistoryView("preview", {
        preview: { supported: true, unavailableReason: "absent" },
      })
    ).toEqual({ mode: "text", note: "absent" });
  });
});

describe("restoreState", () => {
  const live = "a: 1\n";
  it("is disabled for the working tree and without a selection", () => {
    expect(
      restoreState({ selection: WORKTREE, revision: "x", liveContent: live }).enabled
    ).toBe(false);
    expect(
      restoreState({ selection: undefined, revision: "x", liveContent: live }).enabled
    ).toBe(false);
  });

  it("is disabled while loading, for an absent file, and when identical", () => {
    const base = { selection: "abc1234", liveContent: live };
    expect(restoreState({ ...base, revision: undefined })).toMatchObject({
      enabled: false,
      title: expect.stringMatching(/loading/i),
    });
    expect(restoreState({ ...base, revision: null })).toMatchObject({
      enabled: false,
      title: expect.stringMatching(/did not exist/),
    });
    expect(restoreState({ ...base, revision: live })).toMatchObject({
      enabled: false,
      title: expect.stringMatching(/already matches/),
    });
  });

  it("is enabled for a commit whose content differs", () => {
    expect(
      restoreState({ selection: "abc1234", revision: "a: 2\n", liveContent: live })
        .enabled
    ).toBe(true);
    // An empty file at that commit is still restorable.
    expect(
      restoreState({ selection: "abc1234", revision: "", liveContent: live }).enabled
    ).toBe(true);
  });
});
