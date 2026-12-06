import { describe, expect, it } from "vitest";
import {
  UNCOMMITTED_HASH,
  ageBucket,
  blameHunks,
  blameMatchesContent,
  blameText,
  buildFieldBlame,
  escapeMarkdown,
  fieldBlameMap,
  yamlPathRanges,
  type BlameLineLike,
} from "./blame.core";

const A = "a".repeat(40);
const B = "b".repeat(40);
const Z = UNCOMMITTED_HASH;

const mk = (
  hash: string,
  date: string,
  contents: string[],
  start = 1
): BlameLineLike[] =>
  contents.map((content, i) => ({
    line: start + i,
    hash,
    author: hash === Z ? "Not committed" : hash[0].toUpperCase(),
    date,
    summary: hash === Z ? "" : `commit ${hash[0]}`,
    content,
  }));

describe("blameHunks", () => {
  it("groups consecutive same-commit lines", () => {
    const lines = [
      ...mk(A, "2026-01-01T00:00:00Z", ["a", "b"]),
      ...mk(B, "2026-02-01T00:00:00Z", ["c"], 3),
      ...mk(A, "2026-01-01T00:00:00Z", ["d"], 4),
    ];
    expect(
      blameHunks(lines).map((h) => [h.startLine, h.endLine, h.entry.hash])
    ).toEqual([
      [1, 2, A],
      [3, 3, B],
      [4, 4, A],
    ]);
    expect(blameHunks([])).toEqual([]);
  });
});

describe("blameMatchesContent", () => {
  const text = blameText(mk(A, "x", ["a", "b"]));
  it("matches with or without the final newline", () => {
    expect(text).toBe("a\nb");
    expect(blameMatchesContent(text, "a\nb")).toBe(true);
    expect(blameMatchesContent(text, "a\nb\n")).toBe(true);
    expect(blameMatchesContent(text, "a\nbb\n")).toBe(false);
    expect(blameMatchesContent("", "")).toBe(true);
  });
  it("round-trips CRLF files (blame lines keep their \\r)", () => {
    const crlf = blameText(mk(A, "x", ["a\r", "b\r"]));
    expect(blameMatchesContent(crlf, "a\r\nb\r\n")).toBe(true);
  });
});

describe("ageBucket", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");
  const at = (date: string, hash = A) => ageBucket(mk(hash, date, ["x"])[0], now);
  it("buckets by age, uncommitted first", () => {
    expect(at("2026-12-06T11:00:00Z", Z)).toBe(0);
    expect(at("2026-12-06T11:00:00Z")).toBe(1);
    expect(at("2026-12-03T00:00:00Z")).toBe(2);
    expect(at("2026-11-20T00:00:00Z")).toBe(3);
    expect(at("2026-03-01T00:00:00Z")).toBe(4);
    expect(at("2020-01-01T00:00:00Z")).toBe(5);
    expect(at("garbage")).toBe(5);
  });
});

describe("escapeMarkdown", () => {
  it("escapes markdown syntax", () => {
    expect(escapeMarkdown("fix *bold* [x](y) `c`")).toBe(
      "fix \\*bold\\* \\[x\\]\\(y\\) \\`c\\`"
    );
  });
});

const YAML_TEXT = [
  "general:", //            1
  "  name: orders", //      2
  "  # a comment", //       3
  "  description: >", //    4
  "    long text", //       5
  "    continues", //       6
  "columns:", //            7
  "  - name: id", //        8
  "    type: int", //       9
  "  - name: total", //    10
  "    type: number", //   11
  "tags: [a, b]", //       12
].join("\n");

describe("yamlPathRanges", () => {
  const r = yamlPathRanges(YAML_TEXT + "\n");
  it("maps scalar fields to their line", () => {
    expect(r.get("general.name")).toEqual({ start: 2, end: 2 });
    expect(r.get("columns.0.type")).toEqual({ start: 9, end: 9 });
    expect(r.get("columns.1.name")).toEqual({ start: 10, end: 10 });
  });
  it("covers multi-line scalars and whole collections", () => {
    expect(r.get("general.description")).toEqual({ start: 4, end: 6 });
    expect(r.get("general")).toEqual({ start: 1, end: 6 });
    expect(r.get("columns")).toEqual({ start: 7, end: 11 });
    expect(r.get("columns.0")).toEqual({ start: 8, end: 9 });
    expect(r.get("tags")).toEqual({ start: 12, end: 12 });
    expect(r.get("tags.1")).toEqual({ start: 12, end: 12 });
  });
  it("works without a final newline and on CRLF text", () => {
    expect(yamlPathRanges(YAML_TEXT).get("columns.1.type")).toEqual({
      start: 11,
      end: 11,
    });
    const crlf = yamlPathRanges(YAML_TEXT.split("\n").join("\r\n") + "\r\n");
    expect(crlf.get("general.description")).toEqual({ start: 4, end: 6 });
    expect(crlf.get("columns.1.type")).toEqual({ start: 11, end: 11 });
  });
  it("returns an empty map for invalid YAML", () => {
    expect(yamlPathRanges("a: [unclosed\n b: :").size).toBe(0);
  });
});

describe("fieldBlameMap / buildFieldBlame", () => {
  const lines = [
    ...mk(A, "2026-01-01T00:00:00Z", YAML_TEXT.split("\n")),
  ];
  // Line 9 (columns.0.type) changed later by B; line 2 is uncommitted.
  lines[8] = { ...lines[8], hash: B, date: "2026-06-01T00:00:00Z", author: "B" };
  lines[1] = { ...lines[1], hash: Z, date: "2025-01-01T00:00:00Z" };

  it("picks the most recent line in each range, uncommitted wins", () => {
    const m = buildFieldBlame(lines);
    expect(m.get("columns.0.type")?.hash).toBe(B);
    expect(m.get("columns.0")?.hash).toBe(B);
    expect(m.get("columns")?.hash).toBe(B);
    expect(m.get("columns.1.name")?.hash).toBe(A);
    expect(m.get("general.name")?.hash).toBe(Z);
    expect(m.get("general")?.hash).toBe(Z);
    expect(m.get("tags")?.hash).toBe(A);
  });

  it("omits ranges with no blamed line", () => {
    const m = fieldBlameMap(lines.slice(0, 2), new Map([["x", { start: 50, end: 60 }]]));
    expect(m.size).toBe(0);
  });
});
