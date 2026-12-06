import { describe, expect, it } from "vitest";
import {
  filterCommits,
  mergeCommits,
  parentFolder,
  statusPresentation,
} from "./repo-commits.core";

const c = (hash: string, message = "m", author_name = "a") => ({
  hash,
  message,
  author_name,
});

describe("mergeCommits", () => {
  it("appends and dedupes by hash", () => {
    const out = mergeCommits([c("a"), c("b")], [c("b"), c("c"), c("c")]);
    expect(out.map((x) => x.hash)).toEqual(["a", "b", "c"]);
  });
});

describe("filterCommits", () => {
  const list = [c("abc123", "Fix bug", "Jan"), c("def456", "Add feature", "Eve")];
  it("returns all for blank query", () => {
    expect(filterCommits(list, "  ")).toBe(list);
  });
  it("matches message, author, hash case-insensitively", () => {
    expect(filterCommits(list, "FIX")).toHaveLength(1);
    expect(filterCommits(list, "eve")[0].hash).toBe("def456");
    expect(filterCommits(list, "ABC1")[0].hash).toBe("abc123");
    expect(filterCommits(list, "zzz")).toHaveLength(0);
  });
});

describe("statusPresentation", () => {
  it("maps known and unknown statuses", () => {
    expect(statusPresentation("A").label).toBe("Added");
    expect(statusPresentation("D").className).toContain("red");
    expect(statusPresentation("X").letter).toBe("X");
  });
});

describe("parentFolder", () => {
  it("returns the folder part", () => {
    expect(parentFolder("a/b/c.yaml")).toBe("a/b");
    expect(parentFolder("c.yaml")).toBe("");
  });
});
