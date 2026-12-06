import { describe, expect, it } from "vitest";
import {
  LOG_FORMAT,
  assertValidRelativePath,
  assertValidRev,
  isMissingObjectError,
  isUnbornBranchError,
  mapToProjectRelative,
  parseLog,
  parseNameStatus,
  toFileHistory,
  toProjectRelative,
} from "./git.core";

const rec = (h: string, a: string, d: string, s: string, ns = "") =>
  `\x1e${h}\0${a}\0${d}\0${s}\0\n\n${ns}`;

describe("toProjectRelative", () => {
  it("is identity at the repo root", () => {
    expect(toProjectRelative("", "a/b.yaml")).toBe("a/b.yaml");
  });
  it("strips the prefix and drops outsiders", () => {
    expect(toProjectRelative("proj/", "proj/a/b.yaml")).toBe("a/b.yaml");
    expect(toProjectRelative("proj/", "other/a.yaml")).toBeNull();
    expect(toProjectRelative("proj/", "project2/a.yaml")).toBeNull();
    expect(toProjectRelative("proj/", "proj/")).toBeNull();
  });
  it("maps lists", () => {
    expect(mapToProjectRelative("p/", ["p/a", "x/b", "p/c/d"])).toEqual([
      "a",
      "c/d",
    ]);
  });
});

describe("parseNameStatus", () => {
  it("parses A/M/D/R/C/T and skips unknown", () => {
    expect(
      parseNameStatus(
        "A\ta.yaml\nM\tb.yaml\nD\tc.yaml\nR100\told.yaml\tnew.yaml\nC75\tx\ty\nT\tt\nU\tu\n"
      )
    ).toEqual([
      { status: "A", path: "a.yaml" },
      { status: "M", path: "b.yaml" },
      { status: "D", path: "c.yaml" },
      { status: "R", path: "new.yaml", oldPath: "old.yaml" },
      { status: "C", path: "y", oldPath: "x" },
      { status: "T", path: "t" },
    ]);
  });
  it("handles empty input", () => {
    expect(parseNameStatus("")).toEqual([]);
  });
});

describe("parseLog / toFileHistory", () => {
  it("parses a rename commit, a normal commit and a root commit", () => {
    const raw =
      rec("h3", "Ann", "2026-01-03T10:00:00+01:00", "Rename", "R090\told.yaml\tnew.yaml\n") +
      rec("h2", "Bob", "2026-01-02T10:00:00+01:00", "Edit", "M\told.yaml\n") +
      rec("h1", "Ann", "2026-01-01T10:00:00+01:00", "Root", "A\told.yaml\n");
    const commits = parseLog(raw);
    expect(commits).toHaveLength(3);
    expect(toFileHistory(commits)).toEqual([
      { hash: "h3", message: "Rename", author_name: "Ann", date: "2026-01-03T10:00:00+01:00", path: "new.yaml", oldPath: "old.yaml" },
      { hash: "h2", message: "Edit", author_name: "Bob", date: "2026-01-02T10:00:00+01:00", path: "old.yaml" },
      { hash: "h1", message: "Root", author_name: "Ann", date: "2026-01-01T10:00:00+01:00", path: "old.yaml" },
    ]);
  });
  it("keeps odd subjects intact", () => {
    const [c] = parseLog(rec("h", "A", "d", "fix: tab\there, 'quotes' \"x\"", "M\tf\n"));
    expect(c.message).toBe("fix: tab\there, 'quotes' \"x\"");
    expect(c.files).toEqual([{ status: "M", path: "f" }]);
  });
  it("tolerates a subject containing a newline", () => {
    const [c] = parseLog(rec("h", "A", "d", "line1\nline2", "M\tf\n"));
    expect(c.message).toBe("line1\nline2");
    expect(c.files).toHaveLength(1);
  });
  it("parses commits without file lists (plain log)", () => {
    const commits = parseLog(rec("h1", "A", "d", "s") + rec("h2", "B", "d", "t"));
    expect(commits.map((c) => c.hash)).toEqual(["h1", "h2"]);
    expect(commits[0].files).toEqual([]);
    expect(toFileHistory(commits)[0]).not.toHaveProperty("path");
  });
  it("returns [] for empty output and exposes the format", () => {
    expect(parseLog("")).toEqual([]);
    expect(LOG_FORMAT).toContain("%H");
  });
});

describe("validators", () => {
  it("accepts valid revs", () => {
    for (const r of ["HEAD", "HEAD^", "abcd", "0123456789abcdef0123456789abcdef01234567", "abc1234^"]) {
      expect(() => assertValidRev(r)).not.toThrow();
    }
  });
  it("rejects invalid revs", () => {
    for (const r of ["", "abc", "--output=x", "main", "HEAD~1", "HEAD^^", "ABCDEF", "abcd ", "abcd:../x", "HEAD\n"]) {
      expect(() => assertValidRev(r)).toThrow();
    }
  });
  it("accepts valid paths", () => {
    for (const p of ["a.yaml", "a/b/c.yaml", "a..b/c", "dir/..file"]) {
      expect(() => assertValidRelativePath(p)).not.toThrow();
    }
  });
  it("rejects unsafe paths", () => {
    for (const p of ["", "/etc/passwd", "../x", "a/../b", "a/..", "-rf", "--output=x", "a\\..\\b", "C:\\x", "a\0b"]) {
      expect(() => assertValidRelativePath(p)).toThrow();
    }
  });
});

describe("error classifiers", () => {
  it("detects missing objects", () => {
    expect(isMissingObjectError("fatal: path 'x' does not exist in 'abc'")).toBe(true);
    expect(isMissingObjectError("fatal: path 'x' exists on disk, but not in 'HEAD'")).toBe(true);
    expect(isMissingObjectError("fatal: invalid object name 'abc^'.")).toBe(true);
    expect(isMissingObjectError("fatal: unable to read tree")).toBe(false);
    expect(isMissingObjectError("fatal: Unable to create '.git/index.lock'")).toBe(false);
  });
  it("detects unborn branches", () => {
    expect(isUnbornBranchError("fatal: your current branch 'main' does not have any commits yet")).toBe(true);
    expect(isUnbornBranchError("fatal: bad object HEAD")).toBe(false);
  });
});
