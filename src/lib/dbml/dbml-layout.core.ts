// Pure auto-layout helpers for the DBML diagram — no app/store/Electron/React
// imports, so this can be unit-tested in isolation (see CLAUDE.md "*.core.ts"
// convention). Wraps @dagrejs/dagre to turn a DbmlSchema into node positions;
// dbml-editor.tsx renders those positions as absolutely-positioned table cards
// plus an SVG edge overlay.

import dagre from "@dagrejs/dagre";
import type {
  DbmlColumn,
  DbmlRef,
  DbmlSchema,
  DbmlStickyNote,
  DbmlTable,
  QualifiedName,
} from "./dbml-parser.core";
import type { DbmlNoteLayout } from "./dbml-layout-file.core";

export const TABLE_HEADER_HEIGHT = 32;
export const TABLE_ROW_HEIGHT = 24;
export const TABLE_WIDTH = 220;
export const TABLE_MIN_HEIGHT = TABLE_HEADER_HEIGHT + TABLE_ROW_HEIGHT;

/**
 * Black or white — whichever reads better on a custom `headercolor` header
 * background (standard perceptual-luminance heuristic). Returns null for a
 * malformed hex string (e.g. a headercolor written by hand, or by another
 * DBML tool, that our own writer would never produce) so the caller can fall
 * back to its normal (non-inline) text color instead of guessing.
 */
export function contrastTextColor(hex: string): "#000000" | "#ffffff" | null {
  const clean = hex.replace(/^#/, "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  return luminance > 150 ? "#000000" : "#ffffff";
}

/**
 * The columns actually rendered for a table — every column normally, or just
 * the PK/FK ones when the "keys only" view is on. A ref's columns are always
 * either the PK side or the FK side, so this filter never hides a column an
 * edge needs to anchor to.
 */
export function visibleColumns(
  table: DbmlTable,
  fkColumns: Set<string>,
  showOnlyPkFk: boolean
): DbmlColumn[] {
  if (!showOnlyPkFk) return table.columns;
  return table.columns.filter((c) => c.pk || fkColumns.has(c.name));
}

/**
 * Card height for a table: header + one row per (visible) column, never below
 * the header alone. Takes an explicit column list — always the table's FULL
 * columns for layout/persistence math (auto-layout spacing, bounds, group
 * boxes), but the filtered list from `visibleColumns` when computing what's
 * actually on screen under "keys only" (see table-node.tsx / edge-layer.tsx).
 */
export function tableHeight(columns: DbmlColumn[]): number {
  return TABLE_HEADER_HEIGHT + Math.max(1, columns.length) * TABLE_ROW_HEIGHT;
}

export interface TablePosition {
  x: number; // top-left corner, px
  y: number;
}

const GRID_GAP = 40;

/**
 * Arranges tables with no relationship to any other table being laid out in
 * a compact square-ish grid, filled row by row. Dagre has no edge to rank a
 * disconnected node by, so every such node lands in the same rank — with
 * rankdir "LR" that means a single vertical column — so autoLayoutTables
 * routes them here instead (same idea as dbmlx's "Compact"/degree-zero
 * "Snowflake" fallback: https://github.com/myzenon/dbmlx).
 */
function gridLayout(
  tables: DbmlTable[],
  originX: number,
  originY: number
): Record<string, TablePosition> {
  const positions: Record<string, TablePosition> = {};
  if (tables.length === 0) return positions;
  const cols = Math.max(1, Math.ceil(Math.sqrt(tables.length)));

  let x = originX;
  let y = originY;
  let rowHeight = 0;
  tables.forEach((table, i) => {
    positions[table.name] = { x, y };
    rowHeight = Math.max(rowHeight, tableHeight(table.columns));
    if ((i + 1) % cols === 0) {
      x = originX;
      y += rowHeight + GRID_GAP;
      rowHeight = 0;
    } else {
      x += TABLE_WIDTH + GRID_GAP;
    }
  });
  return positions;
}

/**
 * Auto-layout: one node per table (sized to its column count), one edge per
 * ref. Tables with at least one ref to another table in the schema go
 * through dagre, which ranks them by that relationship graph; tables with no
 * ref to lean on (a fresh diagram with no relationships yet, or a table
 * nobody references) are laid out separately by `gridLayout`, appended below
 * the relational part — otherwise dagre would rank every one of them 0 and
 * stack them in a single column (see `gridLayout`'s comment).
 */
export function autoLayoutTables(schema: DbmlSchema): Record<string, TablePosition> {
  const degree = new Map<string, number>(schema.tables.map((t) => [t.name, 0]));
  for (const ref of schema.refs) {
    if (ref.source.table === ref.target.table) continue;
    if (!degree.has(ref.source.table) || !degree.has(ref.target.table)) continue;
    degree.set(ref.source.table, degree.get(ref.source.table)! + 1);
    degree.set(ref.target.table, degree.get(ref.target.table)! + 1);
  }

  const connected = schema.tables.filter((t) => degree.get(t.name)! > 0);
  const isolated = schema.tables.filter((t) => degree.get(t.name)! === 0);

  if (connected.length === 0) {
    return gridLayout(schema.tables, GRID_GAP, GRID_GAP);
  }

  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: "LR", nodesep: 60, ranksep: 120, marginx: 40, marginy: 40 });
  g.setDefaultEdgeLabel(() => ({}));

  for (const table of connected) {
    g.setNode(table.name, { width: TABLE_WIDTH, height: tableHeight(table.columns) });
  }
  for (const ref of schema.refs) {
    if (ref.source.table === ref.target.table) continue; // dagre can't layout self-edges
    if (!g.hasNode(ref.source.table) || !g.hasNode(ref.target.table)) continue;
    g.setEdge(ref.source.table, ref.target.table);
  }

  dagre.layout(g);

  const positions: Record<string, TablePosition> = {};
  for (const name of g.nodes()) {
    const node = g.node(name);
    if (!node) continue;
    positions[name] = { x: node.x - node.width / 2, y: node.y - node.height / 2 };
  }

  if (isolated.length > 0) {
    const bounds = computeContentBounds(schema, positions);
    Object.assign(positions, gridLayout(isolated, bounds.minX, bounds.minY + bounds.height + GRID_GAP));
  }

  return positions;
}

/**
 * A from-scratch auto-layout (`autoLayoutTables`) that keeps clear of saved
 * sticky notes: when the fresh layout would overlap them, it is shifted as a
 * whole to start below the notes.
 */
export function autoLayoutTablesAvoidingNotes(
  schema: DbmlSchema,
  savedNotes?: Record<string, DbmlNoteLayout>
): Record<QualifiedName, TablePosition> {
  const positions = autoLayoutTables(schema);
  const notes = notesBounds(savedNotes ?? {});
  if (notes.width === 0 && notes.height === 0) return positions;
  const tables = computeContentBounds(schema, positions);
  if (tables.width === 0 && tables.height === 0) return positions;
  const overlaps =
    tables.minX < notes.minX + notes.width &&
    notes.minX < tables.minX + tables.width &&
    tables.minY < notes.minY + notes.height &&
    notes.minY < tables.minY + tables.height;
  if (!overlaps) return positions;
  const dy = notes.minY + notes.height + NEW_TABLE_GAP - tables.minY;
  const shifted: Record<QualifiedName, TablePosition> = {};
  for (const [name, p] of Object.entries(positions)) shifted[name] = { x: p.x, y: p.y + dy };
  return shifted;
}

export interface ContentBounds {
  minX: number;
  minY: number;
  width: number;
  height: number;
}

const NEW_TABLE_GAP = 40;

/**
 * Places every table missing from `existingPositions` (e.g. a table just
 * added in SOURCE, after the diagram already has a saved layout) — stacked
 * in a column below whatever's already positioned, never touching it.
 *
 * This is deliberately NOT "re-run dagre for the full schema and keep the
 * saved positions, using dagre's fresh coordinate only for the new table":
 * dagre has no notion of "this node is pinned" — a fresh full-schema layout
 * reassigns every node's coordinates from scratch, and a disconnected node
 * (no Ref to anything) tends to land at the same fixed origin regardless of
 * how many other tables exist. Cherry-picking just the new table's fresh
 * coordinate then risks placing it exactly on top of an unrelated table that
 * kept its own (older, saved) position — see the regression test below.
 */
export function placeUnpositionedTables(
  schema: DbmlSchema,
  existingPositions: Record<QualifiedName, TablePosition>,
  savedNotes?: Record<string, DbmlNoteLayout>
): Record<QualifiedName, TablePosition> {
  const result: Record<QualifiedName, TablePosition> = { ...existingPositions };
  const unpositioned = schema.tables.filter((t) => !(t.name in existingPositions));
  if (unpositioned.length === 0) return result;

  // Saved sticky notes count as occupied space too, or a new table could
  // land right on one (e.g. the first table added to a notes-only diagram).
  const bounds = unionBounds(
    computeContentBounds(schema, existingPositions),
    notesBounds(savedNotes ?? {})
  );
  const hasExisting = !(bounds.width === 0 && bounds.height === 0);
  const x = hasExisting ? bounds.minX : NEW_TABLE_GAP;
  let y = hasExisting ? bounds.minY + bounds.height + NEW_TABLE_GAP : NEW_TABLE_GAP;

  for (const table of unpositioned) {
    result[table.name] = { x, y };
    y += tableHeight(table.columns) + NEW_TABLE_GAP;
  }
  return result;
}

/** Bounding box of every positioned table, for fit-to-view and sizing the SVG edge overlay. */
export function computeContentBounds(
  schema: DbmlSchema,
  positions: Record<QualifiedName, TablePosition>
): ContentBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const table of schema.tables) {
    const pos = positions[table.name];
    if (!pos) continue;
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x + TABLE_WIDTH);
    maxY = Math.max(maxY, pos.y + tableHeight(table.columns));
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, width: 0, height: 0 };
  return { minX, minY, width: maxX - minX, height: maxY - minY };
}

/** Vertical center (within a table card) of a given column's row, header included. */
export function columnAnchorY(columns: DbmlColumn[], columnName: string): number {
  const idx = columns.findIndex((c) => c.name === columnName);
  const row = idx >= 0 ? idx : 0;
  return TABLE_HEADER_HEIGHT + row * TABLE_ROW_HEIGHT + TABLE_ROW_HEIGHT / 2;
}

export type EdgeSide = "left" | "right";

export interface RefEdgeEnd {
  x: number;
  y: number;
  /** Which side of its table card this end attaches to. */
  side: EdgeSide;
}

export interface RefEdgeGeometry {
  /** SVG path `d`: orthogonal segments with rounded corners (dbdiagram-style). */
  path: string;
  source: RefEdgeEnd;
  target: RefEdgeEnd;
  /** A point on the route's middle segment, for a hover label. */
  mid: { x: number; y: number };
}

/** Horizontal run out of a card before the first bend. */
export const EDGE_STUB = 24;
const EDGE_CORNER_RADIUS = 6;

/**
 * Orthogonal route for one ref line, anchored to the given column rows.
 * Shared by the live `EdgeLayer` overlay and the diagram export serializer so
 * the two can never draw a ref differently.
 *
 * - Target clearly to the right (or left) of the source: leave the facing
 *   side, bend once at the midpoint between the cards, enter the facing side.
 * - Cards overlapping horizontally, or too close for two stubs between them:
 *   both ends leave the same side (the one the target leans toward) and the
 *   line wraps around as a "C". When that C's horizontal run would cross the
 *   other card (side-by-side cards at the same height), the other side is
 *   tried, and failing that the line leaves both cards on their far sides
 *   and goes around above or below them. Card heights (`heights`) are needed
 *   for that check; without them the plain C is used.
 * - Self-ref (`selfRef`): a loop out of the right side and back.
 */
export function computeRefEdge(
  sourcePos: TablePosition,
  sourceY: number,
  targetPos: TablePosition,
  targetY: number,
  selfRef = false,
  heights?: { source: number; target: number }
): RefEdgeGeometry {
  const sLeft = sourcePos.x;
  const sRight = sourcePos.x + TABLE_WIDTH;
  const tLeft = targetPos.x;
  const tRight = targetPos.x + TABLE_WIDTH;

  let source: RefEdgeEnd;
  let target: RefEdgeEnd;
  let points: Array<[number, number]>;

  if (selfRef) {
    const loopX = sRight + EDGE_STUB;
    // Same column on both ends: open the loop up a little so it's visible.
    const ty = targetY === sourceY ? sourceY + TABLE_ROW_HEIGHT / 2 : targetY;
    const sy = targetY === sourceY ? sourceY - TABLE_ROW_HEIGHT / 4 : sourceY;
    source = { x: sRight, y: sy, side: "right" };
    target = { x: sRight, y: ty, side: "right" };
    points = [[sRight, sy], [loopX, sy], [loopX, ty], [sRight, ty]];
  } else if (tLeft >= sRight + EDGE_STUB * 2) {
    const midX = (sRight + tLeft) / 2;
    source = { x: sRight, y: sourceY, side: "right" };
    target = { x: tLeft, y: targetY, side: "left" };
    points = [[sRight, sourceY], [midX, sourceY], [midX, targetY], [tLeft, targetY]];
  } else if (sLeft >= tRight + EDGE_STUB * 2) {
    const midX = (tRight + sLeft) / 2;
    source = { x: sLeft, y: sourceY, side: "left" };
    target = { x: tRight, y: targetY, side: "right" };
    points = [[sLeft, sourceY], [midX, sourceY], [midX, targetY], [tRight, targetY]];
  } else {
    // Overlapping horizontally (or nearly): wrap around a shared side.
    const goRight = tLeft >= sLeft;
    // Strictly inside a card's vertical span (a line along its edge is fine).
    const sTop = sourcePos.y;
    const tTop = targetPos.y;
    const sBottom = heights ? sTop + heights.source : sTop;
    const tBottom = heights ? tTop + heights.target : tTop;
    const inS = (y: number) => y > sTop && y < sBottom;
    const inT = (y: number) => y > tTop && y < tBottom;
    // A right-side C runs at sourceY from sRight outward, and at targetY from
    // tRight outward: it crosses whichever card reaches further right than
    // the other's exit (mirrored for the left side).
    const rightClear = !(tRight > sRight && inT(sourceY)) && !(sRight > tRight && inS(targetY));
    const leftClear = !(tLeft < sLeft && inT(sourceY)) && !(sLeft < tLeft && inS(targetY));
    const wrapRight = goRight ? rightClear || !leftClear : rightClear && !leftClear;

    if (!rightClear && !leftClear) {
      // Side by side and level: leave each card on the side facing away from
      // the other and go around above or below both.
      const sx = goRight ? sLeft : sRight;
      const tx = goRight ? tRight : tLeft;
      const dir = goRight ? -1 : 1;
      const sOut = sx + dir * EDGE_STUB;
      const tOut = tx - dir * EDGE_STUB;
      const above = Math.min(sTop, tTop) - EDGE_STUB;
      const below = Math.max(sBottom, tBottom) + EDGE_STUB;
      const travel = (y: number) => Math.abs(sourceY - y) + Math.abs(targetY - y);
      const aroundY = travel(above) <= travel(below) ? above : below;
      source = { x: sx, y: sourceY, side: goRight ? "left" : "right" };
      target = { x: tx, y: targetY, side: goRight ? "right" : "left" };
      points = [
        [sx, sourceY],
        [sOut, sourceY],
        [sOut, aroundY],
        [tOut, aroundY],
        [tOut, targetY],
        [tx, targetY],
      ];
      return {
        path: roundedPolylinePath(points, EDGE_CORNER_RADIUS),
        source,
        target,
        mid: { x: (sOut + tOut) / 2, y: aroundY },
      };
    }

    if (wrapRight) {
      const outX = Math.max(sRight, tRight) + EDGE_STUB;
      source = { x: sRight, y: sourceY, side: "right" };
      target = { x: tRight, y: targetY, side: "right" };
      points = [[sRight, sourceY], [outX, sourceY], [outX, targetY], [tRight, targetY]];
    } else {
      const outX = Math.min(sLeft, tLeft) - EDGE_STUB;
      source = { x: sLeft, y: sourceY, side: "left" };
      target = { x: tLeft, y: targetY, side: "left" };
      points = [[sLeft, sourceY], [outX, sourceY], [outX, targetY], [tLeft, targetY]];
    }
  }

  const [, b, c] = points;
  return {
    path: roundedPolylinePath(points, EDGE_CORNER_RADIUS),
    source,
    target,
    mid: { x: b[0], y: (b[1] + c[1]) / 2 },
  };
}

/**
 * Path `d` through `points` with each interior corner rounded by a quadratic
 * curve of radius `r` (shrunk to half the shorter adjoining segment, so tiny
 * jogs never overshoot). Zero-length segments and
 * non-bending points are dropped first.
 */
export function roundedPolylinePath(points: Array<[number, number]>, r: number): string {
  const deduped = points.filter(
    (p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]
  );
  // Drop interior points that don't actually bend (e.g. level ends).
  const pts = deduped.filter((p, i) => {
    if (i === 0 || i === deduped.length - 1) return true;
    const [px, py] = deduped[i - 1];
    const [nx, ny] = deduped[i + 1];
    return (p[0] - px) * (ny - p[1]) !== (p[1] - py) * (nx - p[0]);
  });
  if (pts.length === 0) return "";
  const fmt = (n: number) => String(Math.round(n * 100) / 100);
  let d = `M ${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1];
    const [cx, cy] = pts[i];
    const [nx, ny] = pts[i + 1];
    const inLen = Math.hypot(cx - px, cy - py);
    const outLen = Math.hypot(nx - cx, ny - cy);
    const rr = Math.min(r, inLen / 2, outLen / 2);
    const ax = cx - ((cx - px) / inLen) * rr;
    const ay = cy - ((cy - py) / inLen) * rr;
    const bx = cx + ((nx - cx) / outLen) * rr;
    const by = cy + ((ny - cy) / outLen) * rr;
    d += ` L ${fmt(ax)} ${fmt(ay)} Q ${fmt(cx)} ${fmt(cy)} ${fmt(bx)} ${fmt(by)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${fmt(last[0])} ${fmt(last[1])}`;
  return d;
}

/**
 * Crow's-foot notation for one ref end. `many`: the inner symbol (next to the
 * card) is a crow's foot, else a bar. `optional`: the outer symbol is a
 * circle (min zero), else a second bar (min one).
 */
export interface CrowFootEnd {
  many: boolean;
  optional: boolean;
}

export interface RoutedRef {
  ref: DbmlRef;
  geometry: RefEdgeGeometry;
  markers: { source: CrowFootEnd; target: CrowFootEnd };
}

/**
 * Crow's-foot semantics for both ends of a ref. DBML records only one/many
 * per end, so the minimum is inferred:
 * - a "many" end is "zero or many" (nothing in DBML says a parent must have
 *   children);
 * - a "one" end of a one-to-many is "exactly one" when the opposite end's
 *   columns (the FK) are all `not null` or part of the primary key, else
 *   "zero or one";
 * - in a one-to-one, only the end next to the referenced key (the end whose
 *   columns are all primary key, while the other end's are not) can be
 *   "exactly one", by the same FK rule; the end next to the FK table is
 *   "zero or one" (a key row need not have a referencing row). When neither
 *   or both ends are primary key, the FK side is unknown and both ends are
 *   "zero or one".
 */
export function crowFootEnds(
  ref: DbmlRef,
  tableByName: Map<QualifiedName, DbmlTable>
): { source: CrowFootEnd; target: CrowFootEnd } {
  const mandatory = (end: DbmlRef["source"]): boolean => {
    const table = tableByName.get(end.table);
    if (!table || end.columns.length === 0) return false;
    return end.columns.every((name) => {
      const col = table.columns.find((c) => c.name === name);
      return !!col && (!!col.notNull || !!col.pk);
    });
  };
  const isKey = (end: DbmlRef["source"]): boolean => {
    const table = tableByName.get(end.table);
    if (!table || end.columns.length === 0) return false;
    return end.columns.every((name) => !!table.columns.find((c) => c.name === name)?.pk);
  };
  const oneToOne = ref.source.relation === "1" && ref.target.relation === "1";
  const sourceKey = oneToOne && isKey(ref.source);
  const targetKey = oneToOne && isKey(ref.target);
  const endFor = (
    self: DbmlRef["source"],
    other: DbmlRef["source"],
    selfKey: boolean,
    otherKey: boolean
  ): CrowFootEnd => {
    if (self.relation === "*") return { many: true, optional: true };
    // One-to-one: only the referenced-key end may be mandatory.
    if (oneToOne && !(selfKey && !otherKey)) return { many: false, optional: true };
    return { many: false, optional: !mandatory(other) };
  };
  return {
    source: endFor(ref.source, ref.target, sourceKey, targetKey),
    target: endFor(ref.target, ref.source, targetKey, sourceKey),
  };
}

const MARKER_HALF_SPREAD = 6; // crow's-foot prong / bar half-height
const MARKER_INNER = 10; // crow's-foot apex / inner bar distance from the card
const MARKER_OUTER = 16; // outer bar distance from the card
export const MARKER_CIRCLE_R = 3.5;

/**
 * Where a ref end's "1" / "*" label goes while the line is hovered: centred
 * above the crow's-foot marker, inside the straight stub (so a bend never
 * runs through the text). The marker's prongs/bars reach MARKER_HALF_SPREAD
 * above the line; the label's baseline sits just over them.
 */
export function cardinalityLabelPosition(end: RefEdgeEnd): { x: number; y: number } {
  const dir = end.side === "right" ? 1 : -1;
  const centre = (MARKER_OUTER + 2 * MARKER_CIRCLE_R) / 2;
  return { x: end.x + dir * centre, y: end.y - MARKER_HALF_SPREAD - 3 };
}

export interface CrowFootMarker {
  /** Stroked path `d` for the bars/prongs (no fill). */
  path: string;
  /** Optional-end circle; fill it with the canvas background. */
  circle: { cx: number; cy: number; r: number } | null;
}

/**
 * Marker geometry at one ref end, drawn along the line's first stub (which is
 * always horizontal and at least EDGE_STUB long — see computeRefEdge), so it
 * never overlaps a bend.
 */
export function crowFootMarker(end: RefEdgeEnd, kind: CrowFootEnd): CrowFootMarker {
  const dir = end.side === "right" ? 1 : -1;
  const { x, y } = end;
  const at = (d: number) => x + dir * d;
  const parts: string[] = [];
  if (kind.many) {
    const apex = at(MARKER_INNER);
    parts.push(
      `M ${apex} ${y} L ${x} ${y - MARKER_HALF_SPREAD}`,
      `M ${apex} ${y} L ${x} ${y + MARKER_HALF_SPREAD}`,
      `M ${apex} ${y} L ${x} ${y}`
    );
  } else {
    const bx = at(MARKER_INNER);
    parts.push(`M ${bx} ${y - MARKER_HALF_SPREAD} L ${bx} ${y + MARKER_HALF_SPREAD}`);
  }
  let circle: CrowFootMarker["circle"] = null;
  if (kind.optional) {
    circle = { cx: at(MARKER_OUTER + MARKER_CIRCLE_R), cy: y, r: MARKER_CIRCLE_R };
  } else {
    const bx = at(MARKER_OUTER);
    parts.push(`M ${bx} ${y - MARKER_HALF_SPREAD} L ${bx} ${y + MARKER_HALF_SPREAD}`);
  }
  return { path: parts.join(" "), circle };
}

/**
 * Every drawable ref with its route — refs touching a hidden table (collapsed
 * group) or an unpositioned one are skipped. Anchors use the columns actually
 * on screen (`visibleColumns`), so "keys only" moves the anchors with the rows.
 */
export function routeRefs(
  schema: DbmlSchema,
  positions: Record<QualifiedName, TablePosition>,
  fkColumnsByTable: Map<QualifiedName, Set<string>>,
  showOnlyPkFk: boolean,
  hiddenTableNames: Set<QualifiedName>
): RoutedRef[] {
  const tableByName = new Map(schema.tables.map((t) => [t.name, t]));
  const result: RoutedRef[] = [];
  for (const ref of schema.refs) {
    if (hiddenTableNames.has(ref.source.table) || hiddenTableNames.has(ref.target.table)) continue;
    const sourceTable = tableByName.get(ref.source.table);
    const targetTable = tableByName.get(ref.target.table);
    const sourcePos = positions[ref.source.table];
    const targetPos = positions[ref.target.table];
    if (!sourceTable || !targetTable || !sourcePos || !targetPos) continue;
    const sourceCols = visibleColumns(
      sourceTable,
      fkColumnsByTable.get(sourceTable.name) ?? new Set(),
      showOnlyPkFk
    );
    const targetCols = visibleColumns(
      targetTable,
      fkColumnsByTable.get(targetTable.name) ?? new Set(),
      showOnlyPkFk
    );
    const sourceY = sourcePos.y + columnAnchorY(sourceCols, ref.source.columns[0] ?? "");
    const targetY = targetPos.y + columnAnchorY(targetCols, ref.target.columns[0] ?? "");
    result.push({
      ref,
      geometry: computeRefEdge(
        sourcePos,
        sourceY,
        targetPos,
        targetY,
        ref.source.table === ref.target.table,
        { source: tableHeight(sourceCols), target: tableHeight(targetCols) }
      ),
      markers: crowFootEnds(ref, tableByName),
    });
  }
  return result;
}

/** `schema.table.column` key used for column highlight sets. */
export function columnKey(table: QualifiedName, column: string): string {
  return `${table}\u0000${column}`;
}

/**
 * Columns to highlight for a hovered ref or table, dbdiagram-style: every
 * endpoint column of the hovered ref, or of every ref touching the hovered
 * table. Returns the ref ids to emphasise alongside.
 */
export function highlightFor(
  schema: DbmlSchema,
  hover: { kind: "ref"; id: string } | { kind: "table"; name: QualifiedName } | null
): { refIds: Set<string>; columns: Set<string> } {
  const refIds = new Set<string>();
  const columns = new Set<string>();
  if (!hover) return { refIds, columns };
  for (const ref of schema.refs) {
    const hit =
      hover.kind === "ref"
        ? ref.id === hover.id
        : ref.source.table === hover.name || ref.target.table === hover.name;
    if (!hit) continue;
    refIds.add(ref.id);
    for (const c of ref.source.columns) columns.add(columnKey(ref.source.table, c));
    for (const c of ref.target.columns) columns.add(columnKey(ref.target.table, c));
  }
  return { refIds, columns };
}

/** DBML-style one-line description of a ref, e.g. `users.id < posts.user_id`. */
export function describeRef(ref: DbmlRef): string {
  const op =
    ref.source.relation === "1" && ref.target.relation === "1"
      ? "-"
      : ref.source.relation === "*" && ref.target.relation === "*"
        ? "<>"
        : ref.source.relation === "*"
          ? ">"
          : "<";
  const end = (e: DbmlRef["source"]) => {
    const table = e.table.startsWith("public.") ? e.table.slice("public.".length) : e.table;
    const cols = e.columns.length === 1 ? e.columns[0] : `(${e.columns.join(", ")})`;
    return `${table}.${cols}`;
  };
  return `${end(ref.source)} ${op} ${end(ref.target)}`;
}

export const GROUP_PADDING = 16;
export const GROUP_HEADER_HEIGHT = 22;
/** Group box fill: the group color at this alpha, so it reads in both themes. */
export const GROUP_FILL_ALPHA = 0.08;

// Mid-tone hues (Tailwind 500s) that stay legible as a solid header band and
// as a faint tint on both the light and dark canvas.
export const GROUP_PALETTE = [
  "#3b82f6", // blue
  "#8b5cf6", // violet
  "#10b981", // emerald
  "#f59e0b", // amber
  "#f43f5e", // rose
  "#06b6d4", // cyan
  "#f97316", // orange
  "#ec4899", // pink
  "#14b8a6", // teal
  "#6366f1", // indigo
  "#84cc16", // lime
] as const;

/**
 * The color a group is drawn in: its own `[color: …]` setting when that's a
 * valid hex, otherwise a palette color picked by hashing the name — stable
 * across sessions and renames of OTHER groups, and never written to source.
 */
export function groupColor(group: { name: string; color?: string | null }): string {
  if (group.color && contrastTextColor(group.color) !== null) return group.color;
  // FNV-1a — cheap, well-spread for short identifiers.
  let h = 0x811c9dc5;
  for (let i = 0; i < group.name.length; i++) {
    h ^= group.name.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return GROUP_PALETTE[(h >>> 0) % GROUP_PALETTE.length]!;
}

/** `#rgb`/`#rrggbb` → `rgba(r, g, b, alpha)`; `null` for anything else. */
export function hexToRgba(hex: string, alpha: number): string | null {
  const clean = hex.replace(/^#/, "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Bounding box (padded, with room for a label header) around each TableGroup's
 * member tables, for rendering a group container behind them. Groups with no
 * positioned members (e.g. an empty group, or one whose tables were removed
 * from the schema) are omitted.
 */
export function computeGroupBounds(
  schema: DbmlSchema,
  positions: Record<QualifiedName, TablePosition>
): Record<string, ContentBounds> {
  const tableByName = new Map(schema.tables.map((t) => [t.name, t]));
  const result: Record<string, ContentBounds> = {};

  for (const group of schema.groups) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const tableName of group.tables) {
      const table = tableByName.get(tableName);
      const pos = positions[tableName];
      if (!table || !pos) continue;
      minX = Math.min(minX, pos.x);
      minY = Math.min(minY, pos.y);
      maxX = Math.max(maxX, pos.x + TABLE_WIDTH);
      maxY = Math.max(maxY, pos.y + tableHeight(table.columns));
    }
    if (!Number.isFinite(minX)) continue;
    result[group.name] = {
      minX: minX - GROUP_PADDING,
      minY: minY - GROUP_PADDING - GROUP_HEADER_HEIGHT,
      width: maxX - minX + GROUP_PADDING * 2,
      height: maxY - minY + GROUP_PADDING * 2 + GROUP_HEADER_HEIGHT,
    };
  }
  return result;
}

/* ----- Standalone sticky notes ----- */

export const NOTE_HEADER_HEIGHT = 26;

// Fixed "paper" colors in both themes — a sticky note reads as one. Used by
// note-node.tsx on screen and by the SVG export; `.dbml-note-md` in
// globals.css repeats `text` for the markdown body.
export const NOTE_COLORS = {
  body: "#fef9c3",
  header: "#fde68a",
  border: "#eab308",
  text: "#422006",
} as const;
export const NOTE_DEFAULT_WIDTH = 240;
export const NOTE_MIN_WIDTH = 120;
export const NOTE_MIN_HEIGHT = 60;
const NOTE_MAX_DEFAULT_HEIGHT = 360;
const NOTE_LINE_HEIGHT = 16;
const NOTE_BODY_PADDING = 16;
const NOTE_GAP = 40;

/**
 * Starting size for a note that has no saved box yet: fixed width, height
 * from its line count (clamped) — the user can resize it afterwards, and the
 * resized box is what gets saved.
 */
export function defaultNoteSize(content: string): { width: number; height: number } {
  const lines = noteTextLines(content, NOTE_DEFAULT_WIDTH - NOTE_BODY_PADDING).length;
  const height = NOTE_HEADER_HEIGHT + NOTE_BODY_PADDING + Math.max(1, lines) * NOTE_LINE_HEIGHT;
  return {
    width: NOTE_DEFAULT_WIDTH,
    height: Math.min(NOTE_MAX_DEFAULT_HEIGHT, Math.max(NOTE_MIN_HEIGHT, height)),
  };
}

/**
 * Whether `boxes` holds a box for note `name`. Note names are user text, so
 * never look them up with `in`/`[]` alone: `toString`, `constructor` etc.
 * would hit Object.prototype.
 */
export function hasNoteBox(
  boxes: Record<string, DbmlNoteLayout> | undefined,
  name: string
): boolean {
  return !!boxes && Object.prototype.hasOwnProperty.call(boxes, name);
}

/**
 * Note boxes to render: the saved ones as-is, plus every note without one
 * stacked in a column to the right of everything already placed (tables and
 * saved notes), so a new note never lands on top of existing content.
 *
 * Saved boxes of notes missing from `notes` (orphans) are kept in the
 * sidecar, like table positions, so a note that briefly disappears (cut and
 * pasted elsewhere in the file, commented out, deleted then undone) gets its
 * box back. See mergeNoteBoxes.
 *
 * Rename carry-over: when exactly one note has no box and exactly one orphan
 * is in `justRemoved` (names present in the previous parse but not this one),
 * that note was renamed (typing in SOURCE renames on every keystroke) — it
 * takes the orphan's box instead of being re-placed at the default size.
 * Only just-removed orphans count, so the boxes of long-deleted notes never
 * block a rename or get handed to an unrelated new note.
 *
 * The result has no prototype, so any note name is a plain key.
 */
export function placeNotes(
  notes: DbmlStickyNote[],
  tableBounds: ContentBounds,
  saved: Record<string, DbmlNoteLayout> | undefined,
  justRemoved: ReadonlySet<string> = new Set()
): Record<string, DbmlNoteLayout> {
  const result: Record<string, DbmlNoteLayout> = Object.create(null);
  for (const note of notes) {
    if (hasNoteBox(saved, note.name)) result[note.name] = saved![note.name];
  }
  const unplaced = notes.filter((n) => !hasNoteBox(result, n.name));
  if (unplaced.length === 0) return result;

  const names = new Set(notes.map((n) => n.name));
  const orphans = Object.keys(saved ?? {}).filter((k) => !names.has(k) && justRemoved.has(k));
  if (orphans.length === 1 && unplaced.length === 1) {
    result[unplaced[0].name] = saved![orphans[0]];
    return result;
  }

  const occupied = unionBounds(tableBounds, notesBounds(result));
  const empty = occupied.width === 0 && occupied.height === 0;
  const x = empty ? NOTE_GAP : occupied.minX + occupied.width + NOTE_GAP;
  let y = empty ? NOTE_GAP : occupied.minY;
  for (const note of unplaced) {
    const size = defaultNoteSize(note.content);
    result[note.name] = { x, y, ...size };
    y += size.height + NOTE_GAP;
  }
  return result;
}

/**
 * The sidecar's note boxes after rendering `placed` (from placeNotes): every
 * saved box is kept, including those of notes not currently in SOURCE, except
 * an orphan whose box a renamed note took over (same object), which moves to
 * the new name instead of being duplicated. The result has no prototype.
 */
export function mergeNoteBoxes(
  saved: Record<string, DbmlNoteLayout> | undefined,
  placed: Record<string, DbmlNoteLayout>
): Record<string, DbmlNoteLayout> {
  const result: Record<string, DbmlNoteLayout> = Object.create(null);
  const placedBoxes = new Set(Object.values(placed));
  for (const name of Object.keys(saved ?? {})) {
    const box = saved![name];
    if (!hasNoteBox(placed, name) && placedBoxes.has(box)) continue; // renamed away
    result[name] = box;
  }
  for (const name of Object.keys(placed)) result[name] = placed[name];
  return result;
}

/** Bounding box of a set of note boxes (zero box when there are none). */
export function notesBounds(boxes: Record<string, DbmlNoteLayout>): ContentBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of Object.values(boxes)) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, width: 0, height: 0 };
  return { minX, minY, width: maxX - minX, height: maxY - minY };
}

/** Union of two boxes, where a zero-size box means "nothing there". */
export function unionBounds(a: ContentBounds, b: ContentBounds): ContentBounds {
  const aEmpty = a.width === 0 && a.height === 0;
  const bEmpty = b.width === 0 && b.height === 0;
  if (aEmpty) return b;
  if (bEmpty) return a;
  const minX = Math.min(a.minX, b.minX);
  const minY = Math.min(a.minY, b.minY);
  const maxX = Math.max(a.minX + a.width, b.minX + b.width);
  const maxY = Math.max(a.minY + a.height, b.minY + b.height);
  return { minX, minY, width: maxX - minX, height: maxY - minY };
}

export interface NoteTextLine {
  text: string;
  bold: boolean;
}

/**
 * Plain-text rendering of a note's markdown for the SVG export (which can't
 * host HTML): headings become bold lines, list markers become bullets, inline
 * emphasis/code/link markup is stripped, and long lines are word-wrapped to
 * `maxWidthPx` using a rough 11px-sans character width.
 */
export function noteTextLines(content: string, maxWidthPx: number): NoteTextLine[] {
  const maxChars = Math.max(8, Math.floor(maxWidthPx / 6.2));
  const out: NoteTextLine[] = [];
  const lines = content.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  for (const raw of lines) {
    let line = raw.trimEnd();
    let bold = false;
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      line = heading[1];
      bold = true;
    }
    const task = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(line);
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (task) line = `${task[1]}${task[2] === " " ? "☐" : "☑"} ${task[3]}`;
    else if (bullet) line = `${bullet[1]}• ${bullet[2]}`;
    line = stripInlineMarkdown(line);
    if (line.trim() === "") {
      out.push({ text: "", bold: false });
      continue;
    }
    for (const chunk of wrapText(line, maxChars)) out.push({ text: chunk, bold });
  }
  return out;
}

function stripInlineMarkdown(s: string): string {
  return s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1") // links / images → their text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    // `_`/`__` emphasis only at word boundaries, as in markdown-it: the
    // underscores in `user_id` / `post_id` are literal.
    .replace(/(^|[^\p{L}\p{N}_])__(?=\S)(.+?)__(?![\p{L}\p{N}_])/gu, "$1$2")
    .replace(/\*(?=\S)(.+?)\*/g, "$1")
    .replace(/(^|[^\p{L}\p{N}_])_(?=\S)(.+?)_(?![\p{L}\p{N}_])/gu, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`]*)`/g, "$1");
}

function wrapText(line: string, maxChars: number): string[] {
  if (line.length <= maxChars) return [line];
  const indent = /^\s*/.exec(line)?.[0] ?? "";
  const words = line.slice(indent.length).split(/\s+/);
  const result: string[] = [];
  let current = indent;
  for (const word of words) {
    const candidate = current.trim() === "" ? `${current}${word}` : `${current} ${word}`;
    if (candidate.length > maxChars && current.trim() !== "") {
      result.push(current);
      current = `${indent}  ${word}`;
    } else {
      current = candidate;
    }
  }
  if (current.trim() !== "") result.push(current);
  return result;
}
