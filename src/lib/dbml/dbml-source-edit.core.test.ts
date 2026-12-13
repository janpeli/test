import { describe, expect, it } from "vitest";
import { parseDbml } from "./dbml-parser.core";
import { appendStickyNote, setTableGroupColor, setTableHeaderColor } from "./dbml-source-edit.core";

function schemaFor(source: string) {
  const { schema } = parseDbml(source);
  if (!schema) throw new Error("expected the fixture source to parse");
  return schema;
}

describe("setTableHeaderColor", () => {
  it("adds headercolor to a table with no existing bracket", () => {
    const src = "Table users {\n  id int [pk]\n}\n";
    const out = setTableHeaderColor(src, schemaFor(src), "public.users", "#3498DB");
    expect(out).toBe("Table users [headercolor: #3498DB] {\n  id int [pk]\n}\n");
  });

  it("appends headercolor alongside an existing unrelated setting", () => {
    const src = "Table users [note: 'x'] {\n  id int [pk]\n}\n";
    const out = setTableHeaderColor(src, schemaFor(src), "public.users", "#3498DB");
    expect(out).toBe("Table users [note: 'x', headercolor: #3498DB] {\n  id int [pk]\n}\n");
  });

  it("replaces an existing headercolor value", () => {
    const src = "Table users [headercolor: #111111] {\n  id int [pk]\n}\n";
    const out = setTableHeaderColor(src, schemaFor(src), "public.users", "#3498DB");
    expect(out).toBe("Table users [headercolor: #3498DB] {\n  id int [pk]\n}\n");
  });

  it("clears headercolor (color: null), dropping the bracket entirely when nothing else remains", () => {
    const src = "Table users [headercolor: #111111] {\n  id int [pk]\n}\n";
    const out = setTableHeaderColor(src, schemaFor(src), "public.users", null);
    expect(out).toBe("Table users {\n  id int [pk]\n}\n");
  });

  it("clears headercolor but keeps other settings on the line", () => {
    const src = "Table users [headercolor: #111111, note: 'x'] {\n  id int [pk]\n}\n";
    const out = setTableHeaderColor(src, schemaFor(src), "public.users", null);
    expect(out).toBe("Table users [note: 'x'] {\n  id int [pk]\n}\n");
  });

  it("matches a schema-qualified table", () => {
    const src = "Table auth.users {\n  id int [pk]\n}\n";
    const out = setTableHeaderColor(src, schemaFor(src), "auth.users", "#3498DB");
    expect(out).toBe("Table auth.users [headercolor: #3498DB] {\n  id int [pk]\n}\n");
  });

  it("matches a quoted table name with spaces", () => {
    const src = 'Table "Shipping Address" {\n  id int [pk]\n}\n';
    const out = setTableHeaderColor(src, schemaFor(src), 'public.Shipping Address', "#3498DB");
    expect(out).toBe('Table "Shipping Address" [headercolor: #3498DB] {\n  id int [pk]\n}\n');
  });

  it("inserts the bracket after an alias clause", () => {
    const src = "Table auth.sessions as S {\n  id int [pk]\n}\n";
    const out = setTableHeaderColor(src, schemaFor(src), "auth.sessions", "#3498DB");
    expect(out).toBe("Table auth.sessions as S [headercolor: #3498DB] {\n  id int [pk]\n}\n");
  });

  it("only touches the target table's line, leaving others untouched", () => {
    const src = "Table users {\n  id int [pk]\n}\nTable posts {\n  id int [pk]\n}\n";
    const out = setTableHeaderColor(src, schemaFor(src), "public.posts", "#3498DB");
    expect(out).toBe(
      "Table users {\n  id int [pk]\n}\nTable posts [headercolor: #3498DB] {\n  id int [pk]\n}\n"
    );
  });

  it("supports 3-digit hex", () => {
    const src = "Table users {\n  id int [pk]\n}\n";
    const out = setTableHeaderColor(src, schemaFor(src), "public.users", "#abc");
    expect(out).toContain("[headercolor: #abc]");
  });

  it("is a no-op for a table name that doesn't exist", () => {
    const src = "Table users {\n  id int [pk]\n}\n";
    const out = setTableHeaderColor(src, schemaFor(src), "public.does_not_exist", "#3498DB");
    expect(out).toBe(src);
  });

  it("is a no-op for an invalid color string (defends against malformed DBML)", () => {
    const src = "Table users {\n  id int [pk]\n}\n";
    const out = setTableHeaderColor(src, schemaFor(src), "public.users", "not-a-color");
    expect(out).toBe(src);
  });

  it("handles CRLF line endings (e.g. a file checked out with git's core.autocrlf)", () => {
    const src = "Table users {\r\n  id int [pk]\r\n}\r\n";
    const out = setTableHeaderColor(src, schemaFor(src), "public.users", "#3498DB");
    expect(out).toBe("Table users [headercolor: #3498DB] {\r\n  id int [pk]\r\n}\r\n");
  });
});

describe("appendStickyNote", () => {
  it("appends a parseable note with the first free name", () => {
    const src = "Table a {\n  id int\n}\n\nNote note_1 { 'x' }\n";
    const { content, name } = appendStickyNote(src, ["note_1"]);
    expect(name).toBe("note_2");
    const parsed = parseDbml(content);
    expect(parsed.error).toBeNull();
    expect(parsed.schema?.notes.map((n) => n.name)).toEqual(["note_1", "note_2"]);
    expect(parsed.schema?.notes[1].content.trim()).toBe("New note");
  });

  it("keeps CRLF line endings", () => {
    const { content } = appendStickyNote("Table a {\r\n  id int\r\n}\r\n", []);
    expect(content.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("works on an empty file", () => {
    expect(parseDbml(appendStickyNote("", []).content).schema?.notes).toHaveLength(1);
  });
});

describe("setTableGroupColor", () => {
  it("adds color to a group with no settings", () => {
    const src = "TableGroup core {\n  users\n}\n";
    expect(setTableGroupColor(src, "core", "#3498DB")).toBe(
      "TableGroup core [color: #3498DB] {\n  users\n}\n"
    );
  });

  it("replaces an existing color and keeps a note containing commas", () => {
    const src = "TableGroup core [note: 'a, b', color: #111111] {\n  users\n}\n";
    expect(setTableGroupColor(src, "core", "#222222")).toBe(
      "TableGroup core [note: 'a, b', color: #222222] {\n  users\n}\n"
    );
  });

  it("clears the color and drops an emptied bracket", () => {
    expect(setTableGroupColor("TableGroup core [color: #111] {\n}", "core", null)).toBe(
      "TableGroup core {\n}"
    );
    expect(
      setTableGroupColor("TableGroup core [color: #111, note: 'x'] {\n}", "core", null)
    ).toBe("TableGroup core [note: 'x'] {\n}");
  });

  it("matches quoted names and only the named group, preserving CRLF", () => {
    const src = 'TableGroup other {\r\n}\r\nTableGroup "my group" {\r\n}\r\n';
    expect(setTableGroupColor(src, "my group", "#abcdef")).toBe(
      'TableGroup other {\r\n}\r\nTableGroup "my group" [color: #abcdef] {\r\n}\r\n'
    );
  });

  it("returns null for an unknown group or invalid color", () => {
    const src = "TableGroup core {\n}";
    expect(setTableGroupColor(src, "nope", "#123456")).toBeNull();
    expect(setTableGroupColor(src, "core", "red")).toBeNull();
  });

  it("returns the content unchanged when clearing a color that isn't set", () => {
    const src = "TableGroup core [note: 'x'] {\n}";
    expect(setTableGroupColor(src, "core", null)).toBe(src);
    expect(setTableGroupColor("TableGroup core {\n}", "core", null)).toBe("TableGroup core {\n}");
  });

  it("replaces a leading color in place", () => {
    expect(
      setTableGroupColor("TableGroup core [color: #111, note: 'x'] {\n}", "core", "#222")
    ).toBe("TableGroup core [color: #222, note: 'x'] {\n}");
  });

  it("finds a header whose `{` is on the next line", () => {
    const src = "TableGroup core\n{\n  users\n}\n";
    expect(setTableGroupColor(src, "core", "#123456")).toBe(
      "TableGroup core [color: #123456]\n{\n  users\n}\n"
    );
  });

  it("handles a `]` inside a quoted setting value", () => {
    const src = "TableGroup core [note: 'see [docs]'] {\n}";
    expect(setTableGroupColor(src, "core", "#123456")).toBe(
      "TableGroup core [note: 'see [docs]', color: #123456] {\n}"
    );
  });

  it("edits settings spread over several lines, keeping their layout", () => {
    const src = "TableGroup core [\n  note: 'n',\n  color: #111\n] {\n  users\n}\n";
    expect(setTableGroupColor(src, "core", "#222")).toBe(
      "TableGroup core [\n  note: 'n',\n  color: #222\n] {\n  users\n}\n"
    );
    expect(setTableGroupColor(src, "core", null)).toBe(
      "TableGroup core [\n  note: 'n'\n] {\n  users\n}\n"
    );
    const leading = "TableGroup core [\n  color: #111,\n  note: 'n'\n] {\n}";
    expect(setTableGroupColor(leading, "core", null)).toBe("TableGroup core [\n  note: 'n'\n] {\n}");
  });

  it("doesn't treat `color:` inside a note as the color setting", () => {
    const src = "TableGroup core [note: 'legacy, color: #fff'] {\n}";
    expect(setTableGroupColor(src, "core", "#123456")).toBe(
      "TableGroup core [note: 'legacy, color: #fff', color: #123456] {\n}"
    );
    expect(setTableGroupColor(src, "core", null)).toBe(src);
    const both = "TableGroup core [note: 'a, color: #fff', color: #111] {\n}";
    expect(setTableGroupColor(both, "core", null)).toBe(
      "TableGroup core [note: 'a, color: #fff'] {\n}"
    );
  });

  it("finds bare names containing combining marks", () => {
    // Devanagari vowel sign (U+093E) and an NFD accent (U+0301) are \p{M}.
    const hindi = "TableGroup खाता {\n  t\n}\n";
    expect(setTableGroupColor(hindi, "खाता", "#123456")).toBe(
      "TableGroup खाता [color: #123456] {\n  t\n}\n"
    );
    const nfd = "TableGroup café [note: 'x'] {\n}";
    expect(setTableGroupColor(nfd, "café", "#123456")).toBe(
      "TableGroup café [note: 'x', color: #123456] {\n}"
    );
  });

  it("finds quoted names containing escaped quotes", () => {
    // @dbml/core reports the name raw, escapes included: `team \"core\"`.
    const src = 'TableGroup "team \\"core\\"" {\n  t\n}\n';
    expect(setTableGroupColor(src, 'team \\"core\\"', "#123456")).toBe(
      'TableGroup "team \\"core\\"" [color: #123456] {\n  t\n}\n'
    );
    expect(setTableGroupColor(src, "team \\", "#123456")).toBeNull();
  });

  it("returns null for an unterminated quoted name", () => {
    expect(setTableGroupColor('TableGroup "core {\n}', "core {\n}", "#123456")).toBeNull();
  });

  it("ignores TableGroup text inside sticky notes, strings and comments", () => {
    const src = [
      "Note note_1 {",
      "  '''",
      "  Example:",
      "  TableGroup core {",
      "  '''",
      "}",
      "// TableGroup core {",
      "/* TableGroup core {",
      "*/",
      "Table users {",
      "  id int [note: 'TableGroup core {']",
      "}",
      "TableGroup core {",
      "  users",
      "}",
      "",
    ].join("\n");
    const out = setTableGroupColor(src, "core", "#3498DB");
    expect(out).toBe(src.replace("TableGroup core {\n  users", "TableGroup core [color: #3498DB] {\n  users"));
    expect(schemaFor(out!).groups[0]?.color).toBe("#3498DB");
  });

  it("finds group names with non-ASCII letters", () => {
    const src = "Table t {\n  id int\n}\nTableGroup účty {\n  t\n}\n";
    const out = setTableGroupColor(src, "účty", "#3498DB");
    expect(out).toBe(src.replace("TableGroup účty {", "TableGroup účty [color: #3498DB] {"));
    expect(schemaFor(out!).groups[0]?.color).toBe("#3498DB");
  });

  it("never writes the color into a trailing line comment", () => {
    const src = "TableGroup g [\n  note: 'x' // owner team\n] {\n}";
    expect(setTableGroupColor(src, "g", "#ff0000")).toBe(
      "TableGroup g [\n  note: 'x', color: #ff0000 // owner team\n] {\n}"
    );
    const parsed = setTableGroupColor(
      "Table t {\n  id int\n}\nTableGroup g [\n  note: 'x' // owner team\n] {\n  t\n}\n",
      "g",
      "#ff0000"
    );
    expect(schemaFor(parsed!).groups[0]?.color).toBe("#ff0000");
    const commented = "TableGroup g [\n  color: #111 // brand\n] {\n}";
    expect(setTableGroupColor(commented, "g", "#222")).toBe(
      "TableGroup g [\n  color: #222 // brand\n] {\n}"
    );
  });

  it("recognizes an existing color that follows a comment", () => {
    expect(setTableGroupColor("TableGroup g [/* brand */ color: #111] {\n}", "g", "#222")).toBe(
      "TableGroup g [/* brand */ color: #222] {\n}"
    );
    expect(
      setTableGroupColor("TableGroup g [note: 'n', /* brand */ color: #111] {\n}", "g", null)
    ).toBe("TableGroup g [note: 'n'] {\n}");
  });

  it("produces source that still parses with the new color", () => {
    const src = "Table users {\n  id int\n}\nTableGroup core [note: 'n'] {\n  users\n}\n";
    const out = setTableGroupColor(src, "core", "#3498DB");
    expect(schemaFor(out!).groups[0]?.color).toBe("#3498DB");
  });
});
