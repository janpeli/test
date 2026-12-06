/**
 * Pure blame helpers for the renderer — no app/store/Monaco imports, so they
 * are unit-testable in isolation (see blame.core.test.ts).
 *
 * Inputs are `git blame` lines as returned by `window.project.getFileBlame`
 * (`GitBlameLine` in electron/src/project/git.core.ts); only the structural
 * subset below is needed here.
 */

import { LineCounter, isMap, isScalar, isSeq, parseDocument } from "yaml";

export interface BlameLineLike {
  line: number;
  hash: string;
  author: string;
  date: string;
  summary: string;
  content: string;
}

/** The hash `git blame` reports for lines not committed yet. */
export const UNCOMMITTED_HASH = "0000000000000000000000000000000000000000";

export function isUncommitted(hash: string): boolean {
  return hash === UNCOMMITTED_HASH;
}

/** A run of consecutive lines attributed to the same commit. */
export interface BlameHunk<L extends BlameLineLike = BlameLineLike> {
  startLine: number;
  endLine: number;
  // The hunk's first line (carries hash/author/date/summary).
  entry: L;
}

/** Groups consecutive same-commit lines into hunks (input in line order). */
export function blameHunks<L extends BlameLineLike>(
  lines: readonly L[]
): BlameHunk<L>[] {
  const hunks: BlameHunk<L>[] = [];
  for (const l of lines) {
    const last = hunks[hunks.length - 1];
    if (last && last.entry.hash === l.hash && last.endLine === l.line - 1) {
      last.endLine = l.line;
    } else {
      hunks.push({ startLine: l.line, endLine: l.line, entry: l });
    }
  }
  return hunks;
}

/** The blamed file text reassembled from the blame lines (no final newline). */
export function blameText(lines: readonly BlameLineLike[]): string {
  return lines.map((l) => l.content).join("\n");
}

/**
 * True when the editor buffer `content` is exactly the text that was blamed
 * (tolerating the file's final newline, which blame does not report). When
 * false, the blame is stale: it describes the file on disk, not the buffer.
 */
export function blameMatchesContent(text: string, content: string): boolean {
  return content === text || content === text + "\n";
}

/**
 * Age bucket for colouring: 0 = uncommitted, 1 = < 1 day, 2 = < 1 week,
 * 3 = < 1 month, 4 = < 1 year, 5 = older (or unparseable).
 */
export function ageBucket(entry: BlameLineLike, now: number = Date.now()): number {
  if (isUncommitted(entry.hash)) return 0;
  const t = Date.parse(entry.date);
  if (Number.isNaN(t)) return 5;
  const days = (now - t) / 86_400_000;
  if (days < 1) return 1;
  if (days < 7) return 2;
  if (days < 31) return 3;
  if (days < 366) return 4;
  return 5;
}

/** Short hash for display. */
export function shortHash(hash: string): string {
  return hash.slice(0, 7);
}

/** Escapes text for inclusion in a Markdown hover (Monaco IMarkdownString). */
export function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|<>~]/g, "\\$&");
}

/** Inclusive 1-based line range. */
export interface LineRange {
  start: number;
  end: number;
}

/**
 * Maps every map key / sequence item in a YAML document to the line range it
 * occupies (key line through the last line of its value), keyed by the
 * dot-joined path used by the form (`general.name`, `columns.0.type`). The
 * root is not included. Returns an empty map when the text does not parse.
 */
export function yamlPathRanges(text: string): Map<string, LineRange> {
  const out = new Map<string, LineRange>();
  const lc = new LineCounter();
  let doc;
  try {
    doc = parseDocument(text, { lineCounter: lc, keepSourceTokens: false });
  } catch {
    return out;
  }
  if (doc.errors.length > 0) return out;

  const lineOf = (offset: number) => lc.linePos(Math.max(0, offset)).line;
  // `end` is exclusive (and for block values usually the newline after the
  // last character), so step back one char to stay on the value's last line.
  const rangeOf = (start: number, end: number): LineRange => {
    const s = lineOf(start);
    return { start: s, end: Math.max(s, lineOf(Math.max(start, end - 1))) };
  };
  const nodeRange = (n: unknown): [number, number] | null => {
    const r = (n as { range?: [number, number, number] } | null)?.range;
    return r ? [r[0], r[1]] : null;
  };

  const walk = (node: unknown, path: string) => {
    if (isMap(node)) {
      for (const pair of node.items) {
        const key = isScalar(pair.key) ? pair.key.value : pair.key;
        if (key === null || key === undefined || typeof key === "object") continue;
        const p = path === "" ? String(key) : `${path}.${String(key)}`;
        const kr = nodeRange(pair.key);
        const vr = nodeRange(pair.value);
        if (kr) out.set(p, rangeOf(kr[0], vr ? Math.max(vr[1], kr[1]) : kr[1]));
        walk(pair.value, p);
      }
    } else if (isSeq(node)) {
      node.items.forEach((item, i) => {
        const p = path === "" ? String(i) : `${path}.${i}`;
        const r = nodeRange(item);
        if (r) out.set(p, rangeOf(r[0], r[1]));
        walk(item, p);
      });
    }
  };
  walk(doc.contents, "");
  return out;
}

/**
 * For each path range, the most recent blame entry among its lines — an
 * uncommitted line always wins. Lines outside the blame (e.g. a range past
 * the end) are ignored; paths with no blamed line are omitted.
 */
export function fieldBlameMap<L extends BlameLineLike>(
  lines: readonly L[],
  ranges: ReadonlyMap<string, LineRange>
): Map<string, L> {
  const byLine = new Map<number, L>();
  const times = new Map<number, number>();
  for (const l of lines) {
    byLine.set(l.line, l);
    times.set(
      l.line,
      isUncommitted(l.hash) ? Number.POSITIVE_INFINITY : Date.parse(l.date) || 0
    );
  }
  const out = new Map<string, L>();
  for (const [path, r] of ranges) {
    let best: L | undefined;
    let bestT = Number.NEGATIVE_INFINITY;
    for (let n = r.start; n <= r.end; n++) {
      const l = byLine.get(n);
      if (!l) continue;
      const t = times.get(n)!;
      if (t > bestT) {
        best = l;
        bestT = t;
      }
    }
    if (best) out.set(path, best);
  }
  return out;
}

/** Convenience: field path → most recent blame entry for the blamed text. */
export function buildFieldBlame<L extends BlameLineLike>(
  lines: readonly L[]
): Map<string, L> {
  return fieldBlameMap(lines, yamlPathRanges(blameText(lines)));
}
