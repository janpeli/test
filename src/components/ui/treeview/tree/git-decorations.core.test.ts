import { describe, it, expect } from "vitest";
import { buildGitDecorations, gitDecorationsEqual } from "./git-decorations.core";

const empty = { staged: [], modified: [], not_added: [], conflicted: [] };

describe("buildGitDecorations", () => {
  it("handles null", () => {
    const d = buildGitDecorations(null);
    expect(d.status.size).toBe(0);
    expect(d.dirtyFolders.size).toBe(0);
  });
  it("applies precedence conflicted > modified > staged > untracked", () => {
    const d = buildGitDecorations({
      staged: ["a/s.yaml", "a/m.yaml", "a/c.yaml"],
      modified: ["a/m.yaml", "a/c.yaml"],
      not_added: ["a/u.yaml", "a/s.yaml"],
      conflicted: ["a/c.yaml"],
    });
    expect(d.status.get("a/c.yaml")).toBe("conflicted");
    expect(d.status.get("a/m.yaml")).toBe("modified");
    expect(d.status.get("a/s.yaml")).toBe("staged");
    expect(d.status.get("a/u.yaml")).toBe("untracked");
  });
  it("marks all ancestor folders dirty, not the root or files", () => {
    const d = buildGitDecorations({ ...empty, modified: ["a/b/c/f.yaml", "a/g.yaml", "top.yaml"] });
    expect([...d.dirtyFolders].sort()).toEqual(["a", "a/b", "a/b/c"]);
  });
});

describe("gitDecorationsEqual", () => {
  it("compares by content", () => {
    const a = buildGitDecorations({ ...empty, modified: ["x/a"] });
    expect(gitDecorationsEqual(a, buildGitDecorations({ ...empty, modified: ["x/a"] }))).toBe(true);
    expect(gitDecorationsEqual(a, buildGitDecorations({ ...empty, staged: ["x/a"] }))).toBe(false);
    expect(gitDecorationsEqual(a, null)).toBe(false);
  });
});
