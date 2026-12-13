import { describe, expect, it } from "vitest";
import {
  autoLayoutTables,
  columnAnchorY,
  computeContentBounds,
  computeGroupBounds,
  GROUP_PALETTE,
  groupColor,
  hexToRgba,
  computeRefEdge,
  defaultNoteSize,
  NOTE_DEFAULT_WIDTH,
  hasNoteBox,
  noteTextLines,
  notesBounds,
  placeNotes,
  mergeNoteBoxes,
  unionBounds,
  cardinalityLabelPosition,
  crowFootEnds,
  crowFootMarker,
  MARKER_CIRCLE_R,
  contrastTextColor,
  EDGE_STUB,
  roundedPolylinePath,
  TABLE_WIDTH,
  placeUnpositionedTables,
  tableHeight,
  visibleColumns,
} from "./dbml-layout.core";
import type { DbmlSchema, DbmlTable } from "./dbml-parser.core";

describe("tableHeight", () => {
  it("is header plus one row per column", () => {
    expect(
      tableHeight([
        { name: "id", type: "int" },
        { name: "name", type: "varchar" },
      ])
    ).toBe(32 + 2 * 24);
  });

  it("never goes below the header + one row, even with zero columns", () => {
    expect(tableHeight([])).toBe(32 + 24);
  });
});

describe("visibleColumns", () => {
  const table = {
    name: "public.posts",
    schemaName: "public",
    tableName: "posts",
    columns: [
      { name: "id", type: "int", pk: true },
      { name: "user_id", type: "int" },
      { name: "title", type: "varchar" },
    ],
  };

  it("returns every column when showOnlyPkFk is off", () => {
    expect(visibleColumns(table, new Set(["user_id"]), false)).toEqual(table.columns);
  });

  it("keeps only pk and fk columns when showOnlyPkFk is on", () => {
    expect(visibleColumns(table, new Set(["user_id"]), true)).toEqual([
      { name: "id", type: "int", pk: true },
      { name: "user_id", type: "int" },
    ]);
  });
});

describe("autoLayoutTables", () => {
  const schema: DbmlSchema = {
    tables: [
      { name: "public.users", schemaName: "public", tableName: "users", columns: [{ name: "id", type: "int" }] },
      { name: "public.posts", schemaName: "public", tableName: "posts", columns: [{ name: "id", type: "int" }] },
    ],
    refs: [
      {
        id: "r1",
        source: { table: "public.users", columns: ["id"], relation: "1" },
        target: { table: "public.posts", columns: ["user_id"], relation: "*" },
      },
    ],
    groups: [], notes: [],
  };

  it("positions every table", () => {
    const positions = autoLayoutTables(schema);
    expect(Object.keys(positions).sort()).toEqual(["public.posts", "public.users"]);
    for (const pos of Object.values(positions)) {
      expect(Number.isFinite(pos.x)).toBe(true);
      expect(Number.isFinite(pos.y)).toBe(true);
    }
  });

  it("skips refs pointing at a table absent from the schema without throwing", () => {
    const withDangling: DbmlSchema = {
      ...schema,
      refs: [
        ...schema.refs,
        {
          id: "r2",
          source: { table: "public.users", columns: ["id"], relation: "1" },
          target: { table: "public.missing", columns: ["x"], relation: "*" },
        },
      ],
    };
    expect(() => autoLayoutTables(withDangling)).not.toThrow();
  });

  it("skips self-referencing refs without throwing", () => {
    const withSelfRef: DbmlSchema = {
      ...schema,
      refs: [
        {
          id: "r3",
          source: { table: "public.users", columns: ["manager_id"], relation: "*" },
          target: { table: "public.users", columns: ["id"], relation: "1" },
        },
      ],
    };
    expect(() => autoLayoutTables(withSelfRef)).not.toThrow();
  });

  it("grids tables with no refs instead of stacking them in one column", () => {
    // Dagre ranks every edgeless node 0; with rankdir "LR" that's a single
    // vertical column. A schema with no relationships at all must not do that.
    const noRefs: DbmlSchema = {
      tables: [
        { name: "public.a", schemaName: "public", tableName: "a", columns: [{ name: "id", type: "int" }] },
        { name: "public.b", schemaName: "public", tableName: "b", columns: [{ name: "id", type: "int" }] },
        { name: "public.c", schemaName: "public", tableName: "c", columns: [{ name: "id", type: "int" }] },
        { name: "public.d", schemaName: "public", tableName: "d", columns: [{ name: "id", type: "int" }] },
      ],
      refs: [],
      groups: [], notes: [],
    };
    const positions = autoLayoutTables(noRefs);
    const xs = new Set(Object.values(positions).map((p) => p.x));
    const ys = new Set(Object.values(positions).map((p) => p.y));
    expect(xs.size).toBeGreaterThan(1); // spread across more than one column
    expect(ys.size).toBeGreaterThan(1); // spread across more than one row
  });

  it("grids a table with no ref alongside a dagre-laid-out relational group", () => {
    const mixed: DbmlSchema = {
      ...schema, // public.users <-> public.posts, related
      tables: [
        ...schema.tables,
        { name: "public.orphan", schemaName: "public", tableName: "orphan", columns: [{ name: "id", type: "int" }] },
      ],
    };
    const positions = autoLayoutTables(mixed);
    expect(Object.keys(positions).sort()).toEqual(["public.orphan", "public.posts", "public.users"]);
    // The orphan must not collide with either related table.
    const orphan = positions["public.orphan"]!;
    for (const name of ["public.users", "public.posts"]) {
      const other = positions[name]!;
      const overlapsX = orphan.x < other.x + 220 && orphan.x + 220 > other.x;
      const overlapsY = orphan.y < other.y + 56 && orphan.y + 56 > other.y;
      expect(overlapsX && overlapsY).toBe(false);
    }
  });
});

describe("placeUnpositionedTables", () => {
  const users = {
    name: "public.users",
    schemaName: "public",
    tableName: "users",
    columns: [{ name: "id", type: "int" }],
  };
  const tabulka1 = {
    name: "public.tabulka1",
    schemaName: "public",
    tableName: "tabulka1",
    columns: [
      { name: "a", type: "int" },
      { name: "b", type: "int" },
    ],
  };

  it("regression: a newly-added table never lands on top of an already-saved one", () => {
    // Reproduces the reported bug: `users` was saved back when it was the
    // only table (so it sits wherever its own solo auto-layout put it —
    // here, arbitrarily, far from the origin); `tabulka1` has just been
    // added and has no saved position yet.
    const schema = { tables: [tabulka1, users], refs: [], groups: [], notes: [] };
    const existing = { "public.users": { x: 500, y: 500 } };

    const placed = placeUnpositionedTables(schema, existing);

    expect(placed["public.users"]).toEqual({ x: 500, y: 500 }); // untouched
    const newPos = placed["public.tabulka1"]!;
    // Must not overlap the users card (220 wide, ~80 tall for 1 column).
    const overlapsX = newPos.x < 500 + 220 && newPos.x + 220 > 500;
    const overlapsY = newPos.y < 500 + 56 && newPos.y + 56 > 500;
    expect(overlapsX && overlapsY).toBe(false);
  });

  it("keeps every already-positioned table exactly where it was", () => {
    const schema = { tables: [users, tabulka1], refs: [], groups: [], notes: [] };
    const existing = { "public.users": { x: 10, y: 20 } };
    const placed = placeUnpositionedTables(schema, existing);
    expect(placed["public.users"]).toEqual({ x: 10, y: 20 });
  });

  it("stacks multiple new tables without overlapping each other", () => {
    const third = { ...tabulka1, name: "public.third", tableName: "third" };
    const schema = { tables: [tabulka1, third], refs: [], groups: [], notes: [] };
    const placed = placeUnpositionedTables(schema, {});
    expect(placed["public.tabulka1"]!.y).toBeLessThan(placed["public.third"]!.y);
  });

  it("places a new table clear of saved sticky notes", () => {
    // Notes-only diagram: the first table must not land on the note.
    const schema = { tables: [users], refs: [], groups: [], notes: [] };
    const note = { x: 40, y: 40, width: 240, height: 100 };
    const placed = placeUnpositionedTables(schema, {}, { note_1: note })["public.users"]!;
    expect(placed.y).toBeGreaterThanOrEqual(note.y + note.height);
  });

  it("stacks below a note that sits below the tables", () => {
    const schema = { tables: [users, tabulka1], refs: [], groups: [], notes: [] };
    const existing = { "public.users": { x: 0, y: 0 } };
    const note = { x: 0, y: 200, width: 240, height: 100 };
    const placed = placeUnpositionedTables(schema, existing, { n: note })["public.tabulka1"]!;
    expect(placed.y).toBeGreaterThanOrEqual(note.y + note.height);
  });

  it("is a no-op (same object shape) when everything already has a position", () => {
    const schema = { tables: [users], refs: [], groups: [], notes: [] };
    const existing = { "public.users": { x: 10, y: 20 } };
    expect(placeUnpositionedTables(schema, existing)).toEqual(existing);
  });
});

describe("computeContentBounds", () => {
  it("wraps every positioned table", () => {
    const oneTable: DbmlSchema = {
      tables: [
        {
          name: "public.users",
          schemaName: "public",
          tableName: "users",
          columns: [{ name: "id", type: "int" }],
        },
      ],
      refs: [],
      groups: [], notes: [],
    };
    const bounds = computeContentBounds(oneTable, { "public.users": { x: 10, y: 20 } });
    expect(bounds).toEqual({ minX: 10, minY: 20, width: 220, height: 32 + 24 });
  });

  it("returns a zero-size box when nothing is positioned", () => {
    expect(computeContentBounds({ tables: [], refs: [], groups: [], notes: [] }, {})).toEqual({
      minX: 0,
      minY: 0,
      width: 0,
      height: 0,
    });
  });
});

describe("computeGroupBounds", () => {
  const users = { name: "public.users", schemaName: "public", tableName: "users", columns: [{ name: "id", type: "int" }] };
  const posts = { name: "public.posts", schemaName: "public", tableName: "posts", columns: [{ name: "id", type: "int" }] };

  it("wraps a group's member tables with padding and a header", () => {
    const schema: DbmlSchema = {
      tables: [users, posts],
      refs: [],
      groups: [{ name: "content", tables: ["public.users", "public.posts"] }],
      notes: [],
    };
    const positions = {
      "public.users": { x: 0, y: 0 },
      "public.posts": { x: 300, y: 0 },
    };
    const bounds = computeGroupBounds(schema, positions);
    expect(bounds.content).toEqual({
      minX: -16,
      minY: -16 - 22,
      width: 300 + 220 + 32,
      height: (32 + 24) + 32 + 22,
    });
  });

  it("omits a group whose members have no position", () => {
    const schema: DbmlSchema = {
      tables: [users],
      refs: [],
      groups: [{ name: "empty_group", tables: ["public.does_not_exist"] }],
      notes: [],
    };
    expect(computeGroupBounds(schema, {})).toEqual({});
  });
});

describe("contrastTextColor", () => {
  it("picks white text on a dark background", () => {
    expect(contrastTextColor("#111111")).toBe("#ffffff");
  });

  it("picks black text on a light background", () => {
    expect(contrastTextColor("#f5f5f5")).toBe("#000000");
  });

  it("expands and handles 3-digit hex", () => {
    expect(contrastTextColor("#fff")).toBe("#000000");
    expect(contrastTextColor("#000")).toBe("#ffffff");
  });

  it("works without a leading #", () => {
    expect(contrastTextColor("111111")).toBe("#ffffff");
  });

  it("returns null for a malformed color", () => {
    expect(contrastTextColor("not-a-color")).toBeNull();
    expect(contrastTextColor("#12")).toBeNull();
  });
});

describe("columnAnchorY", () => {
  const columns = [
    { name: "id", type: "int" },
    { name: "email", type: "varchar" },
  ];

  it("centers on the header for the first column", () => {
    expect(columnAnchorY(columns, "id")).toBe(32 + 12);
  });

  it("centers on the correct row for a later column", () => {
    expect(columnAnchorY(columns, "email")).toBe(32 + 24 + 12);
  });

  it("falls back to the first row for an unknown column", () => {
    expect(columnAnchorY(columns, "does_not_exist")).toBe(32 + 12);
  });
});

describe("computeRefEdge", () => {
  it("leaves the right side and enters the left side when the target is to the right", () => {
    const e = computeRefEdge({ x: 0, y: 0 }, 44, { x: 400, y: 100 }, 144);
    expect(e.source).toEqual({ x: TABLE_WIDTH, y: 44, side: "right" });
    expect(e.target).toEqual({ x: 400, y: 144, side: "left" });
    expect(e.path.startsWith(`M ${TABLE_WIDTH} 44`)).toBe(true);
    expect(e.path.endsWith("L 400 144")).toBe(true);
    // Bends at the midpoint between the cards.
    expect(e.mid.x).toBe((TABLE_WIDTH + 400) / 2);
  });

  it("mirrors when the target is to the left", () => {
    const e = computeRefEdge({ x: 400, y: 0 }, 44, { x: 0, y: 0 }, 68);
    expect(e.source.side).toBe("left");
    expect(e.target.side).toBe("right");
    expect(e.target.x).toBe(TABLE_WIDTH);
  });

  it("wraps around one side when the cards overlap horizontally", () => {
    const e = computeRefEdge({ x: 0, y: 0 }, 44, { x: 30, y: 300 }, 344);
    expect(e.source.side).toBe("right");
    expect(e.target.side).toBe("right");
    expect(e.mid.x).toBe(30 + TABLE_WIDTH + EDGE_STUB);
  });

  // Does the horizontal segment y=at, spanning [x1,x2], cut into a card?
  const crossesCard = (pts: number[][], card: { x: number; y: number; h: number }) =>
    pts.slice(1).some(([x2, y2], i) => {
      const [x1, y1] = pts[i];
      if (y1 !== y2 || y1 <= card.y || y1 >= card.y + card.h) return false;
      return Math.max(x1, x2) > card.x && Math.min(x1, x2) < card.x + TABLE_WIDTH;
    });
  const pathPoints = (d: string) =>
    [...d.matchAll(/[ML] (-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

  it("never runs through a side-by-side target card at the same height", () => {
    const h = 32 + 6 * 24;
    const src = { x: 0, y: 0 };
    const tgt = { x: TABLE_WIDTH + 10, y: 0 };
    const e = computeRefEdge(src, 44, tgt, 68, false, { source: h, target: h });
    const pts = pathPoints(e.path);
    expect(crossesCard(pts, { ...src, h })).toBe(false);
    expect(crossesCard(pts, { ...tgt, h })).toBe(false);
    // Each end leaves on the side facing away from the other card.
    expect(e.source).toEqual({ x: 0, y: 44, side: "left" });
    expect(e.target).toEqual({ x: tgt.x + TABLE_WIDTH, y: 68, side: "right" });
    // …and goes around above (closer to these top rows than below).
    expect(e.mid.y).toBe(-EDGE_STUB);
  });

  it("mirrors the go-around when the target is the left neighbour", () => {
    const h = 32 + 3 * 24;
    const src = { x: TABLE_WIDTH + 10, y: 0 };
    const tgt = { x: 0, y: 0 };
    const e = computeRefEdge(src, 92, tgt, 92, false, { source: h, target: h });
    expect(e.source.side).toBe("right");
    expect(e.target.side).toBe("left");
    expect(e.mid.y).toBe(h + EDGE_STUB); // bottom rows: go around below
  });

  it("switches the C to the other side when its own side would cross the target", () => {
    // Target slightly right and level with the source row, but the target's
    // row sits outside the source card: a left C is clear.
    const src = { x: 0, y: 0 };
    const tgt = { x: TABLE_WIDTH + 10, y: 0 };
    const e = computeRefEdge(src, 44, tgt, 300, false, { source: 80, target: 400 });
    const pts = pathPoints(e.path);
    expect(e.source.side).toBe("left");
    expect(e.target.side).toBe("left");
    expect(crossesCard(pts, { ...src, h: 80 })).toBe(false);
    expect(crossesCard(pts, { ...tgt, h: 400 })).toBe(false);
  });

  it("draws a self-ref as a loop on the right side", () => {
    const e = computeRefEdge({ x: 0, y: 0 }, 44, { x: 0, y: 0 }, 68, true);
    expect(e.source.side).toBe("right");
    expect(e.target.side).toBe("right");
    expect(e.mid.x).toBe(TABLE_WIDTH + EDGE_STUB);
  });

  it("keeps a same-column self-ref visible", () => {
    const e = computeRefEdge({ x: 0, y: 0 }, 44, { x: 0, y: 0 }, 44, true);
    expect(e.source.y).not.toBe(e.target.y);
  });
});

describe("roundedPolylinePath", () => {
  it("rounds interior corners and drops zero-length segments", () => {
    const d = roundedPolylinePath([[0, 0], [10, 0], [10, 0], [10, 20]], 6);
    expect(d).toBe("M 0 0 L 5 0 Q 10 0 10 5 L 10 20");
  });

  it("is a straight line when the ends are level", () => {
    const d = roundedPolylinePath([[0, 5], [50, 5], [50, 5], [100, 5]], 6);
    expect(d).toBe("M 0 5 L 100 5");
  });
});

describe("crow's foot", () => {
  const users = {
    name: "public.users",
    schemaName: "public",
    tableName: "users",
    columns: [{ name: "id", type: "int", pk: true }],
  };
  const posts = (notNull: boolean) => ({
    name: "public.posts",
    schemaName: "public",
    tableName: "posts",
    columns: [{ name: "user_id", type: "int", notNull }],
  });
  const ref = {
    id: "r",
    source: { table: "public.posts", columns: ["user_id"], relation: "*" as const },
    target: { table: "public.users", columns: ["id"], relation: "1" as const },
  };
  const tables = (notNull: boolean) =>
    new Map<string, DbmlTable>([
      [users.name, users],
      [posts(notNull).name, posts(notNull)],
    ]);

  it("marks the many end zero-or-many and the one end exactly-one for a not-null FK", () => {
    expect(crowFootEnds(ref, tables(true))).toEqual({
      source: { many: true, optional: true },
      target: { many: false, optional: false },
    });
  });

  it("makes the one end zero-or-one when the FK is nullable", () => {
    expect(crowFootEnds(ref, tables(false)).target).toEqual({ many: false, optional: true });
  });

  describe("one-to-one", () => {
    const oneToOne = (
      sourceCols: string[],
      targetCols: string[]
    ) => ({
      id: "r11",
      source: { table: "public.users", columns: sourceCols, relation: "1" as const },
      target: { table: "public.profiles", columns: targetCols, relation: "1" as const },
    });
    const profiles = (notNull: boolean) => ({
      name: "public.profiles",
      schemaName: "public",
      tableName: "profiles",
      columns: [
        { name: "id", type: "int", pk: true },
        { name: "user_id", type: "int", notNull },
      ],
    });
    const map = (notNull: boolean) =>
      new Map<string, DbmlTable>([
        [users.name, users],
        ["public.profiles", profiles(notNull)],
      ]);

    it("keeps the FK-table end zero-or-one even when the FK is not null", () => {
      expect(crowFootEnds(oneToOne(["id"], ["user_id"]), map(true))).toEqual({
        source: { many: false, optional: false },
        target: { many: false, optional: true },
      });
    });

    it("makes the key end zero-or-one when the FK is nullable", () => {
      expect(crowFootEnds(oneToOne(["id"], ["user_id"]), map(false)).source).toEqual({
        many: false,
        optional: true,
      });
    });

    it("treats both ends as zero-or-one when both are primary keys", () => {
      expect(crowFootEnds(oneToOne(["id"], ["id"]), map(true))).toEqual({
        source: { many: false, optional: true },
        target: { many: false, optional: true },
      });
    });
  });

  it("draws a crow's foot pointing into the card, with an outer circle when optional", () => {
    const m = crowFootMarker({ x: 100, y: 50, side: "right" }, { many: true, optional: true });
    expect(m.path).toContain("M 110 50 L 100 44");
    expect(m.path).toContain("M 110 50 L 100 56");
    expect(m.circle).toEqual({ cx: 100 + 16 + MARKER_CIRCLE_R, cy: 50, r: MARKER_CIRCLE_R });
  });

  it("draws two bars for exactly-one, mirrored on the left side", () => {
    const m = crowFootMarker({ x: 100, y: 50, side: "left" }, { many: false, optional: false });
    expect(m.circle).toBeNull();
    expect(m.path).toBe("M 90 44 L 90 56 M 84 44 L 84 56");
  });

  it("puts the hover label above the marker, inside the straight stub", () => {
    const right = cardinalityLabelPosition({ x: 100, y: 50, side: "right" });
    const left = cardinalityLabelPosition({ x: 100, y: 50, side: "left" });
    expect(right.x).toBeGreaterThan(100);
    expect(right.x).toBeLessThan(100 + EDGE_STUB);
    expect(left.x).toBe(200 - right.x);
    // Above the prongs (which reach 6px above the line).
    expect(right.y).toBeLessThan(50 - 6);
  });

  it("keeps markers within the straight stub", () => {
    const m = crowFootMarker({ x: 0, y: 0, side: "right" }, { many: true, optional: true });
    expect(m.circle!.cx + m.circle!.r).toBeLessThanOrEqual(EDGE_STUB);
  });
});

describe("sticky notes", () => {
  const zero = { minX: 0, minY: 0, width: 0, height: 0 };

  it("keeps saved note boxes and places new notes right of the tables", () => {
    const boxes = placeNotes(
      [
        { name: "saved", content: "x" },
        { name: "fresh", content: "one\ntwo" },
      ],
      { minX: 0, minY: 10, width: 500, height: 300 },
      { saved: { x: 5, y: 5, width: 100, height: 60 } }
    );
    expect(boxes.saved).toEqual({ x: 5, y: 5, width: 100, height: 60 });
    expect(boxes.fresh.x).toBe(540);
    expect(boxes.fresh.y).toBe(5);
    expect(boxes.fresh.width).toBe(NOTE_DEFAULT_WIDTH);
  });

  it("stacks several new notes without overlap on an empty canvas", () => {
    const boxes = placeNotes(
      [
        { name: "a", content: "a" },
        { name: "b", content: "b" },
      ],
      zero,
      undefined
    );
    expect(boxes.b.y).toBeGreaterThanOrEqual(boxes.a.y + boxes.a.height);
  });

  it("grows the default height with the content, within limits", () => {
    const short = defaultNoteSize("hi");
    const long = defaultNoteSize(Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n"));
    const huge = defaultNoteSize(Array.from({ length: 200 }, () => "x").join("\n"));
    expect(long.height).toBeGreaterThan(short.height);
    expect(huge.height).toBe(360);
  });

  it("unions bounds, treating a zero box as empty", () => {
    expect(unionBounds(zero, { minX: 5, minY: 5, width: 1, height: 1 })).toEqual({
      minX: 5,
      minY: 5,
      width: 1,
      height: 1,
    });
    expect(
      unionBounds({ minX: 0, minY: 0, width: 10, height: 10 }, notesBounds({ n: { x: 20, y: -5, width: 5, height: 5 } }))
    ).toEqual({ minX: 0, minY: -5, width: 25, height: 15 });
  });

  it("flattens note markdown for export", () => {
    const lines = noteTextLines("## Legend\n- **Blue**: identity\n- [x] done\n\n`code` [link](http://x)\n", 400);
    expect(lines).toEqual([
      { text: "Legend", bold: true },
      { text: "• Blue: identity", bold: false },
      { text: "☑ done", bold: false },
      { text: "", bold: false },
      { text: "code link", bold: false },
    ]);
  });

  it("treats Object.prototype names as ordinary note names", () => {
    const boxes = placeNotes(
      [
        { name: "toString", content: "a" },
        { name: "constructor", content: "b" },
        { name: "__proto__", content: "c" },
      ],
      zero,
      {}
    );
    for (const name of ["toString", "constructor", "__proto__"]) {
      expect(Object.prototype.hasOwnProperty.call(boxes, name)).toBe(true);
      expect(boxes[name].width).toBe(NOTE_DEFAULT_WIDTH);
    }
    expect(hasNoteBox({}, "toString")).toBe(false);
  });

  it("keeps the box of a note renamed in SOURCE", () => {
    const moved = { x: 900, y: -40, width: 333, height: 222 };
    const boxes = placeNotes(
      [
        { name: "keep", content: "k" },
        { name: "legend2", content: "x" },
      ],
      { minX: 0, minY: 0, width: 500, height: 300 },
      { keep: { x: 0, y: 400, width: 100, height: 60 }, legend: moved, gone: { x: 1, y: 1, width: 1, height: 1 } },
      new Set(["legend"])
    );
    expect(boxes.legend2).toEqual(moved);
    expect(Object.keys(boxes).sort()).toEqual(["keep", "legend2"]);
  });

  it("does not hand a long-deleted note's box to a new note", () => {
    const boxes = placeNotes(
      [{ name: "fresh", content: "x" }],
      zero,
      { old: { x: 900, y: 900, width: 333, height: 222 } },
      new Set()
    );
    expect(boxes.fresh.width).toBe(NOTE_DEFAULT_WIDTH);
  });

  it("keeps boxes of notes missing from SOURCE, but moves a renamed note's box", () => {
    const legend = { x: 900, y: -40, width: 600, height: 400 };
    const keep = { x: 0, y: 400, width: 100, height: 60 };
    // Note cut out of the file: its box survives the merge…
    const cut = mergeNoteBoxes({ keep, legend }, placeNotes([{ name: "keep", content: "k" }], zero, { keep, legend }, new Set(["legend"])));
    expect(cut.legend).toEqual(legend);
    // …so pasting it back restores the box.
    expect(placeNotes([{ name: "legend", content: "x" }], zero, cut).legend).toEqual(legend);
    // A rename moves the box rather than duplicating it.
    const saved = { keep, legend };
    const renamed = mergeNoteBoxes(
      saved,
      placeNotes([{ name: "keep", content: "k" }, { name: "legend2", content: "x" }], zero, saved, new Set(["legend"]))
    );
    expect(Object.keys(renamed).sort()).toEqual(["keep", "legend2"]);
    expect(renamed.legend2).toEqual(legend);
  });

  it("places fresh boxes when the rename is ambiguous", () => {
    const boxes = placeNotes(
      [
        { name: "c", content: "x" },
        { name: "d", content: "y" },
      ],
      zero,
      { a: { x: 900, y: 900, width: 333, height: 222 } }
    );
    expect(boxes.c.width).toBe(NOTE_DEFAULT_WIDTH);
    expect(boxes.d.width).toBe(NOTE_DEFAULT_WIDTH);
  });

  it("keeps underscores inside words but strips _emphasis_", () => {
    const [line] = noteTextLines("posts.user_id via post_id, _italic_ and __bold__ *star*", 2000);
    expect(line.text).toBe("posts.user_id via post_id, italic and bold star");
  });

  it("word-wraps long lines", () => {
    const lines = noteTextLines("word ".repeat(40).trim(), 100);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(l.text.length).toBeLessThanOrEqual(20);
  });
});

describe("groupColor", () => {
  it("uses the group's own valid color", () => {
    expect(groupColor({ name: "core", color: "#123456" })).toBe("#123456");
  });

  it("falls back to a stable palette color when unset or invalid", () => {
    const a = groupColor({ name: "core" });
    expect(GROUP_PALETTE).toContain(a);
    expect(groupColor({ name: "core", color: null })).toBe(a);
    expect(groupColor({ name: "core", color: "red" })).toBe(a);
  });

  it("spreads different names across the palette", () => {
    const names = ["auth", "billing", "core", "catalog", "orders", "users", "audit", "sync"];
    const colors = new Set(names.map((name) => groupColor({ name })));
    expect(colors.size).toBeGreaterThan(3);
  });
});

describe("hexToRgba", () => {
  it("converts short and long hex", () => {
    expect(hexToRgba("#fff", 0.5)).toBe("rgba(255, 255, 255, 0.5)");
    expect(hexToRgba("#3b82f6", 0.08)).toBe("rgba(59, 130, 246, 0.08)");
  });

  it("returns null for non-hex input", () => {
    expect(hexToRgba("blue", 1)).toBeNull();
  });
});
