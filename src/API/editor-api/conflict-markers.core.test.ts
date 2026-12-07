import { describe, expect, it } from "vitest";
import { hasConflictMarkers, isConflictedFile } from "./conflict-markers.core";

describe("hasConflictMarkers", () => {
  it("detects a standard merge conflict hunk", () => {
    const content = [
      "general:",
      "<<<<<<< HEAD",
      "  name: ours",
      "=======",
      "  name: theirs",
      ">>>>>>> feature",
      "",
    ].join("\n");
    expect(hasConflictMarkers(content)).toBe(true);
  });

  it("detects a diff3-style hunk with a base section", () => {
    const content = [
      "<<<<<<< HEAD",
      "a: 1",
      "||||||| merged common ancestors",
      "a: 0",
      "=======",
      "a: 2",
      ">>>>>>> origin/main",
    ].join("\n");
    expect(hasConflictMarkers(content)).toBe(true);
  });

  it("handles CRLF line endings and bare markers without labels", () => {
    const content = "<<<<<<<\r\nx\r\n=======\r\ny\r\n>>>>>>>\r\n";
    expect(hasConflictMarkers(content)).toBe(true);
  });

  it("ignores clean content", () => {
    expect(hasConflictMarkers("general:\n  name: x\n")).toBe(false);
    expect(hasConflictMarkers("")).toBe(false);
  });

  it("ignores null / non-string input", () => {
    expect(hasConflictMarkers(undefined)).toBe(false);
    expect(hasConflictMarkers(null)).toBe(false);
  });

  it("ignores a lone separator (markdown setext heading)", () => {
    expect(hasConflictMarkers("Title\n=======\n\nText\n")).toBe(false);
  });

  it("ignores an incomplete hunk", () => {
    expect(hasConflictMarkers("<<<<<<< HEAD\na\n=======\nb\n")).toBe(false);
    expect(hasConflictMarkers("<<<<<<< HEAD\na\n>>>>>>> x\n")).toBe(false);
  });

  it("ignores markers that are not at column 0 or are too long", () => {
    expect(hasConflictMarkers("  <<<<<<< HEAD\n=======\n>>>>>>> x\n")).toBe(false);
    expect(hasConflictMarkers("<<<<<<<< HEAD\n=======\n>>>>>>> x\n")).toBe(false);
    expect(hasConflictMarkers('s: "<<<<<<< x ======= >>>>>>> y"\n')).toBe(false);
  });

  it("requires markers in order", () => {
    expect(hasConflictMarkers(">>>>>>> x\n=======\n<<<<<<< HEAD\n")).toBe(false);
  });
});

describe("isConflictedFile", () => {
  const hunk = "<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n";
  it("FORM files: markers alone", () => {
    expect(isConflictedFile(hunk, ["SOURCE", "FORM"], "o.yaml", [])).toBe(true);
  });
  it("other files: only when git lists them as conflicted", () => {
    expect(isConflictedFile(hunk, ["SOURCE", "MARKDOWN"], "help.md", [])).toBe(false);
    expect(isConflictedFile(hunk, ["SOURCE", "MARKDOWN"], "help.md", ["help.md"])).toBe(true);
  });
  it("no markers: never", () => {
    expect(isConflictedFile("a", ["FORM"], "o.yaml", ["o.yaml"])).toBe(false);
  });
});
