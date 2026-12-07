import { describe, expect, it } from "vitest";
import {
  commitEnablement,
  discardSummary,
  actionPaths,
  discardablePaths,
  groupActionsFor,
  rowActionsFor,
  uniquePaths,
  withRenameSources,
} from "./changes-actions.core";

describe("rowActionsFor / groupActionsFor", () => {
  it("maps groups to actions", () => {
    expect(rowActionsFor("staged")).toEqual(["unstage"]);
    expect(rowActionsFor("modified")).toEqual(["stage", "discard"]);
    expect(rowActionsFor("not_added")).toEqual(["stage", "discard"]);
    expect(rowActionsFor("conflicted")).toEqual(["resolve"]);
    expect(groupActionsFor("conflicted")).toEqual([]);
    expect(groupActionsFor("deleted")).toEqual(["stage", "discard"]);
  });
});

describe("discardablePaths", () => {
  it("keeps untracked and unstaged paths, drops fully staged ones", () => {
    const unstaged = new Set(["b.yaml", "c.yaml"]);
    const untracked = new Set(["new.yaml"]);
    expect(
      discardablePaths(
        ["a.yaml", "b.yaml", "new.yaml", "c.yaml"],
        unstaged,
        untracked,
      ),
    ).toEqual(["b.yaml", "new.yaml", "c.yaml"]);
    expect(discardablePaths(["a.yaml"], unstaged, untracked)).toEqual([]);
  });
});

describe("commitEnablement", () => {
  const base = {
    message: "msg",
    stagedCount: 0,
    trackedUnstagedCount: 0,
    conflictedCount: 0,
    busy: false,
  };
  it("labels by staged state", () => {
    expect(commitEnablement({ ...base, stagedCount: 1 }).label).toBe("Commit");
    expect(commitEnablement({ ...base, trackedUnstagedCount: 1 }).label).toBe(
      "Commit all",
    );
  });
  it("disables on empty message, nothing, conflicts, busy", () => {
    expect(
      commitEnablement({ ...base, stagedCount: 1, message: "  " }).disabled,
    ).toBe(true);
    expect(commitEnablement(base).reason).toBe("Nothing to commit");
    expect(
      commitEnablement({ ...base, stagedCount: 1, conflictedCount: 1 })
        .disabled,
    ).toBe(true);
    expect(
      commitEnablement({ ...base, stagedCount: 1, busy: true }).disabled,
    ).toBe(true);
    expect(commitEnablement({ ...base, stagedCount: 2 }).disabled).toBe(false);
  });
});

describe("commitEnablement — merge / unsaved edits", () => {
  const base = {
    message: "msg",
    stagedCount: 0,
    trackedUnstagedCount: 0,
    conflictedCount: 0,
    busy: false,
  };
  it("allows concluding a merge whose result equals HEAD", () => {
    const e = commitEnablement({ ...base, mergeInProgress: true });
    expect(e.disabled).toBe(false);
    expect(e.mode).toBe("staged");
  });
  it("still blocks a merge with conflicts", () => {
    expect(
      commitEnablement({ ...base, mergeInProgress: true, conflictedCount: 1 })
        .disabled,
    ).toBe(true);
  });
  it("enables Commit all when only unsaved editor edits exist", () => {
    const e = commitEnablement({ ...base, dirtyEditorCount: 2 });
    expect(e.disabled).toBe(false);
    expect(e.mode).toBe("all");
    expect(e.saveRequired).toBe(true);
  });
  it("does not require saving when git already has changes", () => {
    expect(
      commitEnablement({ ...base, dirtyEditorCount: 1, trackedUnstagedCount: 1 })
        .saveRequired,
    ).toBe(false);
    expect(commitEnablement({ ...base, stagedCount: 1 }).saveRequired).toBe(false);
  });
});

describe("actionPaths", () => {
  const unstaged = new Set(["m", "d"]);
  const untracked = new Set(["u"]);
  it("drops already-staged deletions from stage", () => {
    expect(actionPaths("stage", ["d", "staged-del", "u"], unstaged, untracked))
      .toEqual(["d", "u"]);
  });
  it("passes unstage/resolve through", () => {
    expect(actionPaths("unstage", ["x"], unstaged, untracked)).toEqual(["x"]);
    expect(actionPaths("resolve", ["x"], unstaged, untracked)).toEqual(["x"]);
  });
});

describe("misc", () => {
  it("uniquePaths dedupes", () => {
    expect(uniquePaths(["a", "b"], ["b", "c"])).toEqual(["a", "b", "c"]);
  });
  it("discardSummary splits", () => {
    expect(discardSummary(["a", "b"], new Set(["b"]))).toEqual({
      deleted: ["b"],
      restored: ["a"],
    });
  });
});

describe("withRenameSources", () => {
  it("adds the old path of a staged rename", () => {
    expect(withRenameSources(["b.yaml", "x.yaml"], { "b.yaml": "a.yaml" })).toEqual([
      "b.yaml",
      "x.yaml",
      "a.yaml",
    ]);
  });
  it("does not duplicate an old path already listed", () => {
    expect(withRenameSources(["b.yaml", "a.yaml"], { "b.yaml": "a.yaml" })).toEqual([
      "b.yaml",
      "a.yaml",
    ]);
  });
});
