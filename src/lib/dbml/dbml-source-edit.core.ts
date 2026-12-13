// Pure helpers that edit a .dbml file's SOURCE TEXT for schema-level settings
// a user changes through the diagram UI (currently: a table's header color) —
// as opposed to dbml-layout-file.core.ts, which persists purely visual state
// (positions, collapsed groups) to the sidecar file instead. headercolor is a
// real DBML table setting (dbdiagram.io-compatible), so it belongs in the
// source, not the sidecar — that keeps it portable to any other DBML tool.
//
// No monaco/app/store imports, so this can be unit-tested in isolation (see
// CLAUDE.md "*.core.ts" convention).

import { resolveTable } from "./dbml-source-info.core";
import type { DbmlSchema, QualifiedName } from "./dbml-parser.core";

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/;

// Captures: 1) "Table <name>" (name quoted or bare, optionally schema-qualified)
// 2) an optional " as alias" clause  3) an optional "[ ...settings... ]"
// 4) everything from the opening "{" onward (kept verbatim).
const TABLE_HEADER_LINE_RE =
  /^(\s*Table\s+(?:"[^"]+"|[\w.]+))(\s+as\s+(?:"[^"]+"|[\w]+))?(?:\s*\[([^\]]*)\])?(\s*\{.*)$/i;

/**
 * Sets (or clears, with `color: null`) a table's `headercolor` setting by
 * editing its `Table ... {` header line in place — preserving any other
 * settings already on that line. A no-op (returns `content` unchanged) if
 * the table can't be found, or `color` isn't a valid `#rgb`/`#rrggbb` hex
 * string (defensive: never write malformed DBML into the file).
 */
export function setTableHeaderColor(
  content: string,
  schema: DbmlSchema,
  targetTableName: QualifiedName,
  color: string | null
): string {
  if (color !== null && !HEX_COLOR_RE.test(color)) return content;

  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!;
    // CRLF files keep a trailing "\r" on every line after splitting on "\n"
    // alone; strip it before matching (regex `.`/`$` don't span it) and
    // restore it on the rewritten line so the file's EOL style is preserved.
    const hasCR = rawLine.endsWith("\r");
    const line = hasCR ? rawLine.slice(0, -1) : rawLine;
    const match = TABLE_HEADER_LINE_RE.exec(line);
    if (!match) continue;

    const rawName = match[1]!.replace(/^\s*Table\s+/i, "");
    const table = resolveTable(schema, rawName);
    if (!table || table.name !== targetTableName) continue;

    const [, prefix, asClause = "", existingSettings = "", suffix] = match;
    const items = existingSettings
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !/^headercolor\s*:/i.test(s));
    if (color !== null) items.push(`headercolor: ${color}`);

    const bracket = items.length > 0 ? ` [${items.join(", ")}]` : "";
    lines[i] = `${prefix}${asClause}${bracket}${suffix}${hasCR ? "\r" : ""}`;
    return lines.join("\n");
  }

  return content;
}

// --- TableGroup header scanning ---------------------------------------------
// TableGroup headers are located with a small scanner rather than a per-line
// regex, so that: a header split across lines (`{` on the next line, settings
// spanning lines) is still found; a `]` or `,` inside a quoted setting value
// doesn't end the settings early; and text inside strings ('…', "…", `…`,
// '''…''') or comments (// …, /* … */) — e.g. a sticky note quoting DBML —
// is never mistaken for a header.

/**
 * If a string literal or comment starts at `i`, returns the index just past
 * its end (or `src.length` if unterminated); otherwise `null`.
 */
function skipStringOrComment(src: string, i: number): number | null {
  const c = src[i];
  if (c === "/" && src[i + 1] === "/") {
    const nl = src.indexOf("\n", i);
    return nl === -1 ? src.length : nl;
  }
  if (c === "/" && src[i + 1] === "*") {
    const close = src.indexOf("*/", i + 2);
    return close === -1 ? src.length : close + 2;
  }
  const delim = src.startsWith("'''", i)
    ? "'''"
    : c === "'" || c === '"' || c === "`"
      ? c
      : null;
  if (delim === null) return null;
  let j = i + delim.length;
  while (j < src.length) {
    if (src[j] === "\\") {
      j += 2;
      continue;
    }
    if (src.startsWith(delim, j)) return j + delim.length;
    j++;
  }
  return src.length;
}

/** Skips whitespace and comments starting at `i`; returns the next index. */
function skipTrivia(src: string, i: number): number {
  for (;;) {
    while (i < src.length && /\s/.test(src[i]!)) i++;
    if (src[i] === "/" && (src[i + 1] === "/" || src[i + 1] === "*")) {
      i = skipStringOrComment(src, i)!;
      continue;
    }
    return i;
  }
}

interface TableGroupHeader {
  /** Index just past the group name. */
  nameEnd: number;
  /** Indices of `[` and its matching `]`, if the header has settings. */
  settings: { open: number; close: number } | null;
}

const TABLE_GROUP_KEYWORD_RE = /TableGroup(?=\s)/iy;
// A bare (unquoted) group name: letters in any script, combining marks
// (Devanagari/Thai vowel signs, NFD accents — @dbml/parse accepts `\p{M}` in
// identifiers), digits and `_`. @dbml/core rejects schema-qualified TableGroup
// names, so no `.` here.
const IDENT_CHAR = "\\p{L}\\p{M}\\p{N}_";
const BARE_NAME_RE = new RegExp(`[${IDENT_CHAR}]+`, "uy");
const IDENT_CHAR_RE = new RegExp(`[${IDENT_CHAR}]`, "u");

/** Parses a `TableGroup <name> [settings] {` header whose keyword starts at `i`. */
function parseTableGroupHeader(
  src: string,
  i: number
): (TableGroupHeader & { name: string }) | null {
  let j = skipTrivia(src, i + "TableGroup".length);
  let name: string;
  if (src[j] === '"') {
    // Honor backslash escapes when finding the closing quote. The name is
    // kept raw (escapes not decoded): @dbml/core reports it that way too.
    // A quote ending at EOF (or unterminated) can't be followed by `{`.
    const end = skipStringOrComment(src, j)!;
    if (end >= src.length) return null;
    name = src.slice(j + 1, end - 1);
    j = end;
  } else {
    BARE_NAME_RE.lastIndex = j;
    const m = BARE_NAME_RE.exec(src);
    if (!m) return null;
    name = m[0];
    j += name.length;
  }
  const nameEnd = j;

  j = skipTrivia(src, j);
  let settings: TableGroupHeader["settings"] = null;
  if (src[j] === "[") {
    const open = j;
    j++;
    while (j < src.length && src[j] !== "]") {
      j = skipStringOrComment(src, j) ?? j + 1;
    }
    if (j >= src.length) return null;
    settings = { open, close: j };
    j = skipTrivia(src, j + 1);
  }
  if (src[j] !== "{") return null;
  return { name, nameEnd, settings };
}

/** Finds the top-level `TableGroup <groupName> … {` header in `src`. */
function findTableGroupHeader(src: string, groupName: string): TableGroupHeader | null {
  let depth = 0;
  let i = 0;
  while (i < src.length) {
    const skipped = skipStringOrComment(src, i);
    if (skipped !== null) {
      i = skipped;
      continue;
    }
    const c = src[i]!;
    if (c === "{") depth++;
    else if (c === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0 && (i === 0 || !IDENT_CHAR_RE.test(src[i - 1]!))) {
      TABLE_GROUP_KEYWORD_RE.lastIndex = i;
      if (TABLE_GROUP_KEYWORD_RE.test(src)) {
        const header = parseTableGroupHeader(src, i);
        if (header && header.name === groupName) return header;
      }
    }
    i++;
  }
  return null;
}

/**
 * Splits a settings list (the text between `[` and `]`, starting at absolute
 * index `offset`) into items at top-level commas — commas inside quoted
 * values or comments don't split. Each item is the absolute [start, end) span
 * of its text without surrounding whitespace or comments (so a trailing
 * `// …` or a leading `/* … *\/` is never part of it); an item with no text
 * has start === end. `commaBefore` is the index of the separating comma that
 * precedes it (-1 for the first item).
 */
function splitSettings(
  src: string,
  offset: number,
  end: number
): { start: number; end: number; commaBefore: number }[] {
  const items: { start: number; end: number; commaBefore: number }[] = [];
  let commaBefore = -1;
  let contentStart = -1;
  let contentEnd = -1;
  const pushItem = (segEnd: number) => {
    items.push(
      contentStart === -1
        ? { start: segEnd, end: segEnd, commaBefore }
        : { start: contentStart, end: contentEnd, commaBefore }
    );
    contentStart = contentEnd = -1;
  };
  let i = offset;
  while (i < end) {
    const c = src[i]!;
    if (c === "/" && (src[i + 1] === "/" || src[i + 1] === "*")) {
      i = Math.min(skipStringOrComment(src, i)!, end);
      continue;
    }
    if (c === ",") {
      pushItem(i);
      commaBefore = i;
      i++;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (contentStart === -1) contentStart = i;
    i = Math.min(skipStringOrComment(src, i) ?? i + 1, end);
    contentEnd = i;
  }
  pushItem(end);
  return items;
}

/**
 * Sets (or clears, with `color: null`) a TableGroup's `color` setting on its
 * `TableGroup ... {` header. Only the `color` item is touched: other settings
 * (e.g. `note: '…'`, even with commas, brackets or `color:` inside the text)
 * and the header's own line layout are kept verbatim.
 *
 * Returns the content unchanged when there is nothing to do (clearing a color
 * that isn't set), and `null` when the edit can't be made — an unknown group
 * or an invalid `#rgb`/`#rrggbb` color — so the caller can tell the user
 * rather than fail silently.
 */
export function setTableGroupColor(
  content: string,
  groupName: string,
  color: string | null
): string | null {
  if (color !== null && !HEX_COLOR_RE.test(color)) return null;
  const header = findTableGroupHeader(content, groupName);
  if (!header) return null;

  const splice = (from: number, to: number, text: string) =>
    content.slice(0, from) + text + content.slice(to);

  if (!header.settings) {
    return color === null ? content : splice(header.nameEnd, header.nameEnd, ` [color: ${color}]`);
  }

  const { open, close } = header.settings;
  const items = splitSettings(content, open + 1, close).filter((it) => it.end > it.start);
  const idx = items.findIndex((it) => /^color\s*:/i.test(content.slice(it.start, it.end)));

  if (color !== null) {
    if (idx !== -1) return splice(items[idx]!.start, items[idx]!.end, `color: ${color}`);
    if (items.length === 0) return splice(open + 1, close, `color: ${color}`);
    const last = items[items.length - 1]!;
    return splice(last.end, last.end, `, color: ${color}`);
  }

  if (idx === -1) return content;
  if (items.length === 1) {
    // Drop the now-empty bracket together with the whitespace before it.
    let from = open;
    while (from > header.nameEnd && /\s/.test(content[from - 1]!)) from--;
    return splice(from, close + 1, "");
  }
  const item = items[idx]!;
  // Remove the item with the comma before it — or, for the first item, the
  // comma after it and the whitespace up to the next item.
  return idx > 0 ? splice(item.commaBefore, item.end, "") : splice(item.start, items[1]!.start, "");
}

/**
 * Appends a new standalone sticky note (`Note note_N { '''…''' }`) to the end
 * of the source, named `note_1`, `note_2`, … — the first not already taken.
 * Keeps the source's own line endings.
 */
export function appendStickyNote(
  source: string,
  existingNames: string[]
): { content: string; name: string } {
  const taken = new Set(existingNames);
  let i = 1;
  while (taken.has(`note_${i}`)) i++;
  const name = `note_${i}`;
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const block = [`Note ${name} {`, "  '''", "  New note", "  '''", "}", ""].join(eol);
  const trimmed = source.replace(/\s*$/, "");
  const content = trimmed.length === 0 ? block : `${trimmed}${eol}${eol}${block}`;
  return { content, name };
}
