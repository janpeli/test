import { describe, expect, it } from "vitest";
import {
  diffFields,
  findItemKey,
  formatFieldValue,
  groupBySection,
  isEmptyValue,
  itemKeyCandidates,
  normalizeReferences,
  truncateText,
  valuesEqual,
  type FieldDiffSchema,
} from "./field-diff.core";

// Trimmed-down copy of the Oracle plugin's table schema (data/plugins/…).
const TABLE_SCHEMA: FieldDiffSchema = {
  title: "Oracle Table",
  type: "object",
  properties: {
    general: {
      type: "object",
      title: "Default object properties",
      properties: {
        name: { title: "Name", type: "string" },
        comment: { title: "Description", type: "string" },
        tags: { title: "Tags", type: "array", items: { type: "string" } },
      },
    },
    table: {
      title: "Table properties",
      type: "object",
      properties: {
        schema: {
          title: "Schema",
          type: "object",
          format: "reference",
          properties: { $reference: { type: "string" } },
        },
        tablespace: { title: "Tablespace", type: "string" },
      },
    },
    columns: {
      title: "Columns",
      type: "array",
      items: {
        type: "object",
        required: ["column_name", "datatype"],
        Unique_properties: ["column_name"],
        properties: {
          column_name: { title: "Column name", type: "string" },
          datatype: { title: "Datatype", type: "string" },
          length: { title: "Length", type: "integer" },
          nullable: { title: "Nullable", type: "boolean" },
        },
      },
    },
    constraints: {
      title: "Constraints",
      type: "array",
      items: {
        type: "object",
        required: ["constraint_name", "constraint_type"],
        properties: {
          constraint_name: { title: "Constraint name", type: "string" },
          constraint_type: { title: "Constraint type", type: "string" },
          constrained_column: {
            title: "Constrained column",
            type: "object",
            format: "sub-reference",
          },
        },
      },
    },
  },
};

const col = (column_name: string, extra: Record<string, unknown> = {}) => ({
  column_name,
  datatype: "VARCHAR2",
  length: 100,
  nullable: true,
  ...extra,
});

describe("isEmptyValue / valuesEqual", () => {
  it("treats undefined, null, '', [] and {} as empty", () => {
    for (const v of [undefined, null, "", [], {}]) expect(isEmptyValue(v)).toBe(true);
    for (const v of [0, false, " ", [0], [""], { a: 1 }]) expect(isEmptyValue(v)).toBe(false);
    expect(isEmptyValue({ a: "", b: { c: [] } })).toBe(true);
  });

  it("considers all empty values equal, deeply", () => {
    expect(valuesEqual(undefined, "")).toBe(true);
    expect(valuesEqual({ a: "", b: [] }, {})).toBe(true);
    expect(valuesEqual({ a: { b: null } }, { a: {} })).toBe(true);
    expect(valuesEqual([1, { x: "" }], [1, {}])).toBe(true);
    expect(valuesEqual([1, 2], [2, 1])).toBe(false);
    expect(valuesEqual(0, false)).toBe(false);
    expect(valuesEqual("1", 1)).toBe(false);
  });
});

describe("normalizeReferences", () => {
  it("replaces reference nodes by their ids, recursively", () => {
    expect(
      normalizeReferences({
        a: { $reference: "x/t.tbl" },
        b: [{ $sub_reference: "c1" }, { $sub_reference: ["c2", "c3"] }],
        c: { d: 1 },
      })
    ).toEqual({ a: "x/t.tbl", b: ["c1", ["c2", "c3"]], c: { d: 1 } });
  });
});

describe("diffFields — objects and leaves", () => {
  it("returns no changes for equal data", () => {
    const data = { general: { name: "T" }, columns: [col("id")] };
    expect(diffFields(data, structuredClone(data), TABLE_SCHEMA)).toEqual([]);
  });

  it("ignores normalisation-only differences (absent vs empty)", () => {
    expect(
      diffFields(
        { general: { name: "T" } },
        { general: { name: "T", comment: "", tags: [] }, table: { schema: {} }, constraints: [] },
        TABLE_SCHEMA
      )
    ).toEqual([]);
  });

  it("labels a changed scalar with schema titles", () => {
    expect(
      diffFields({ general: { name: "A" } }, { general: { name: "B" } }, TABLE_SCHEMA)
    ).toEqual([
      {
        path: ["general", "name"],
        labels: ["Default object properties", "Name"],
        label: "Default object properties › Name",
        kind: "changed",
        before: "A",
        after: "B",
      },
    ]);
  });

  it("reports added and removed fields without the absent side", () => {
    const changes = diffFields(
      { general: { name: "A", comment: "old" } },
      { general: { name: "A" }, table: { tablespace: "USERS" } },
      TABLE_SCHEMA
    );
    expect(changes).toEqual([
      {
        path: ["general", "comment"],
        labels: ["Default object properties", "Description"],
        label: "Default object properties › Description",
        kind: "removed",
        before: "old",
      },
      {
        path: ["table", "tablespace"],
        labels: ["Table properties", "Tablespace"],
        label: "Table properties › Tablespace",
        kind: "added",
        after: "USERS",
      },
    ]);
  });

  it("falls back to raw keys without a schema or for unknown keys", () => {
    const changes = diffFields({ x: { y: 1 } }, { x: { y: 2 }, general: { extra: true } }, TABLE_SCHEMA);
    expect(changes.map((c) => [c.label, c.kind])).toEqual([
      ["Default object properties › extra", "added"],
      ["x › y", "changed"],
    ]);
    expect(diffFields({ a: 1 }, { a: 2 })[0].label).toBe("a");
  });

  it("orders changes by schema property order, then data order", () => {
    const changes = diffFields(
      { zzz: 1, general: { name: "A" } },
      { zzz: 2, general: { name: "B" }, columns: [col("id")] },
      TABLE_SCHEMA
    );
    expect(changes.map((c) => c.path[0])).toEqual(["general", "columns", "zzz"]);
  });

  it("compares scalar arrays (tags) as one value", () => {
    const changes = diffFields(
      { general: { tags: ["a", "b"] } },
      { general: { tags: ["a", "c"] } },
      TABLE_SCHEMA
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      label: "Default object properties › Tags",
      kind: "changed",
      before: ["a", "b"],
      after: ["a", "c"],
    });
  });

  it("reports references as their ids", () => {
    const changes = diffFields(
      { table: { schema: { $reference: "s/old.sch" } } },
      { table: { schema: { $reference: "s/new.sch" } } },
      TABLE_SCHEMA
    );
    expect(changes).toEqual([
      expect.objectContaining({
        label: "Table properties › Schema",
        kind: "changed",
        before: "s/old.sch",
        after: "s/new.sch",
      }),
    ]);
  });

  it("treats an empty reference as unset", () => {
    const changes = diffFields(
      { table: { schema: { $reference: "" } } },
      { table: { schema: { $reference: "s/a.sch" } } },
      TABLE_SCHEMA
    );
    expect(changes).toEqual([expect.objectContaining({ kind: "added", after: "s/a.sch" })]);
  });

  it("reports a type change (object → scalar) as one change", () => {
    const changes = diffFields({ a: { b: 1 } }, { a: "text" });
    expect(changes).toEqual([
      expect.objectContaining({ path: ["a"], kind: "changed", before: { b: 1 }, after: "text" }),
    ]);
  });

  it("treats a missing side (new file) as empty", () => {
    const changes = diffFields(null, { general: { name: "T" } }, TABLE_SCHEMA);
    expect(changes).toEqual([
      expect.objectContaining({ path: ["general", "name"], kind: "added", after: "T" }),
    ]);
    expect(diffFields({ general: { name: "T" } }, undefined, TABLE_SCHEMA)).toEqual([
      expect.objectContaining({ kind: "removed", before: "T" }),
    ]);
  });
});

describe("diffFields — arrays of objects", () => {
  it("matches columns by the schema's Unique_properties key", () => {
    const changes = diffFields(
      { columns: [col("id"), col("name")] },
      { columns: [col("id"), col("name", { length: 200 })] },
      TABLE_SCHEMA
    );
    expect(changes).toEqual([
      {
        path: ["columns", 1, "length"],
        labels: ["Columns", "name", "Length"],
        label: "Columns › name › Length",
        kind: "changed",
        before: 100,
        after: 200,
      },
    ]);
  });

  it("reports an inserted item once, not as shifted changes", () => {
    const changes = diffFields(
      { columns: [col("id"), col("name")] },
      { columns: [col("id"), col("code"), col("name")] },
      TABLE_SCHEMA
    );
    expect(changes).toEqual([
      expect.objectContaining({
        path: ["columns", 1],
        label: "Columns › code",
        kind: "added",
        after: col("code"),
      }),
    ]);
  });

  it("reports a removed item with its old index", () => {
    const changes = diffFields(
      { columns: [col("id"), col("code"), col("name")] },
      { columns: [col("id"), col("name")] },
      TABLE_SCHEMA
    );
    expect(changes).toEqual([
      expect.objectContaining({
        path: ["columns", 1],
        label: "Columns › code",
        kind: "removed",
        before: col("code"),
      }),
    ]);
    expect(changes[0]).not.toHaveProperty("after");
  });

  it("reports a reorder once, with the old and new key order", () => {
    const changes = diffFields(
      { columns: [col("a"), col("b"), col("c")] },
      { columns: [col("c"), col("a"), col("b")] },
      TABLE_SCHEMA
    );
    expect(changes).toEqual([
      {
        path: ["columns"],
        labels: ["Columns"],
        label: "Columns",
        kind: "reordered",
        before: ["a", "b", "c"],
        after: ["c", "a", "b"],
      },
    ]);
  });

  it("does not read an add/remove as a reorder", () => {
    const changes = diffFields(
      { columns: [col("a"), col("b"), col("c")] },
      { columns: [col("x"), col("a"), col("c")] },
      TABLE_SCHEMA
    );
    expect(changes.map((c) => [c.kind, c.label])).toEqual([
      ["added", "Columns › x"],
      ["removed", "Columns › b"],
    ]);
  });

  it("combines a reorder with field changes of moved items", () => {
    const changes = diffFields(
      { columns: [col("a"), col("b")] },
      { columns: [col("b", { nullable: false }), col("a")] },
      TABLE_SCHEMA
    );
    expect(changes.map((c) => [c.kind, c.label, c.path])).toEqual([
      ["reordered", "Columns", ["columns"]],
      ["changed", "Columns › b › Nullable", ["columns", 0, "nullable"]],
    ]);
  });

  it("uses required/*_name keys when no Unique_properties is declared", () => {
    const changes = diffFields(
      {
        constraints: [
          { constraint_name: "pk", constraint_type: "PRIMARY KEY" },
          { constraint_name: "uk", constraint_type: "UNIQUE" },
        ],
      },
      {
        constraints: [
          { constraint_name: "uk", constraint_type: "UNIQUE" },
          { constraint_name: "pk", constraint_type: "PRIMARY KEY", constrained_column: { $sub_reference: ["id"] } },
        ],
      },
      TABLE_SCHEMA
    );
    expect(changes.map((c) => [c.kind, c.label, c.after])).toEqual([
      ["reordered", "Constraints", ["uk", "pk"]],
      ["added", "Constraints › pk › Constrained column", ["id"]],
    ]);
  });

  it("uses name / id / general.name without a schema", () => {
    expect(
      diffFields({ xs: [{ name: "a", v: 1 }] }, { xs: [{ name: "a", v: 2 }] })[0].label
    ).toBe("xs › a › v");
    expect(
      diffFields({ xs: [{ id: 7, v: 1 }] }, { xs: [{ id: 7, v: 2 }] })[0].label
    ).toBe("xs › 7 › v");
    expect(
      diffFields(
        { xs: [{ general: { name: "g" }, v: 1 }] },
        { xs: [{ general: { name: "g" }, v: 2 }] }
      )[0].label
    ).toBe("xs › g › v");
  });

  it("falls back to index matching when keys are missing or duplicated", () => {
    const changes = diffFields(
      { columns: [col("a"), col("a")] },
      { columns: [col("a"), col("a", { length: 5 }), col("")] },
      TABLE_SCHEMA
    );
    expect(changes.map((c) => [c.kind, c.label, c.path])).toEqual([
      ["changed", "Columns › #2 › Length", ["columns", 1, "length"]],
      // The empty column_name of the new item is not reported (empty = unset).
      ["added", "Columns › #3 › Datatype", ["columns", 2, "datatype"]],
      ["added", "Columns › #3 › Length", ["columns", 2, "length"]],
      ["added", "Columns › #3 › Nullable", ["columns", 2, "nullable"]],
    ]);
  });

  it("adds a whole array of items when the array was empty", () => {
    const changes = diffFields({ columns: [] }, { columns: [col("a"), col("b")] }, TABLE_SCHEMA);
    expect(changes.map((c) => [c.kind, c.label])).toEqual([
      ["added", "Columns › a"],
      ["added", "Columns › b"],
    ]);
  });

  it("matches items keyed by a sub-reference id", () => {
    const changes = diffFields(
      { keys: [{ name: { $sub_reference: "k1" }, v: 1 }] },
      { keys: [{ name: { $sub_reference: "k1" }, v: 2 }] }
    );
    expect(changes[0].label).toBe("keys › k1 › v");
  });

  it("treats arrays of reference nodes as one value", () => {
    const changes = diffFields(
      { key_attributes: [{ $sub_reference: "a" }] },
      { key_attributes: [{ $sub_reference: "a" }, { $sub_reference: "b" }] }
    );
    expect(changes).toEqual([
      expect.objectContaining({ kind: "changed", before: ["a"], after: ["a", "b"] }),
    ]);
  });

  it("honours caller-supplied key candidates", () => {
    const changes = diffFields(
      { xs: [{ code: "A", v: 1 }, { code: "B", v: 1 }] },
      { xs: [{ code: "B", v: 1 }, { code: "A", v: 2 }] },
      null,
      { keyCandidates: ["code"] }
    );
    expect(changes.map((c) => [c.kind, c.label])).toEqual([
      ["reordered", "xs"],
      ["changed", "xs › A › v"],
    ]);
  });
});

describe("itemKeyCandidates / findItemKey", () => {
  it("orders schema keys, extras, defaults, required, then *_name", () => {
    expect(
      itemKeyCandidates(
        { Unique_properties: ["u"], required: ["r", "name"] },
        [{ foo_name: 1, bar: 2 }],
        ["x"]
      )
    ).toEqual(["u", "x", "name", "id", "general.name", "r", "foo_name"]);
  });

  it("requires a non-empty, unique key on every item of both sides", () => {
    expect(findItemKey([{ name: "a" }], [{ name: "a" }, { name: "b" }], undefined)).toBe("name");
    expect(findItemKey([{ name: "a" }, { name: "a" }], [], undefined)).toBeUndefined();
    expect(findItemKey([{ name: "a" }, { name: " " }], [], undefined)).toBeUndefined();
    expect(findItemKey([{ name: "a", id: 1 }], [{ id: 2 }], undefined)).toBe("id");
    expect(findItemKey([], [], undefined)).toBeUndefined();
  });
});

describe("groupBySection", () => {
  it("groups by top-level path segment in first-seen order", () => {
    const changes = diffFields(
      { general: { name: "A", comment: "x" }, columns: [col("a")], zzz: 1 },
      { general: { name: "B", comment: "y" }, columns: [col("a", { length: 1 })], zzz: 2 },
      TABLE_SCHEMA
    );
    const groups = groupBySection(changes);
    expect(groups.map((g) => [g.key, g.label, g.changes.length])).toEqual([
      ["general", "Default object properties", 2],
      ["columns", "Columns", 1],
      ["zzz", "zzz", 1],
    ]);
  });

  it("puts root-level changes in a '' group", () => {
    expect(groupBySection(diffFields(1, 2))).toEqual([
      { key: "", label: "", changes: [expect.objectContaining({ path: [], kind: "changed" })] },
    ]);
  });
});

describe("formatFieldValue / truncateText", () => {
  it("formats values on one line", () => {
    expect(formatFieldValue("abc")).toBe("abc");
    expect(formatFieldValue(12)).toBe("12");
    expect(formatFieldValue(false)).toBe("false");
    expect(formatFieldValue("")).toBe("—");
    expect(formatFieldValue(undefined)).toBe("—");
    expect(formatFieldValue(["a", "b"])).toBe("a, b");
    expect(formatFieldValue({ $reference: "s/x.sch" })).toBe("s/x.sch");
    expect(formatFieldValue({ column_name: "id", comment: "", length: 5 })).toBe(
      "{ column_name: id, length: 5 }"
    );
    expect(formatFieldValue([{ a: 1 }, { b: 2 }])).toBe("[{ a: 1 }; { b: 2 }]");
  });

  it("truncates with an ellipsis", () => {
    expect(truncateText("abcdef", 10)).toBe("abcdef");
    expect(truncateText("abcdef", 4)).toBe("abc…");
    expect(truncateText("abcdef", 0)).toBe("");
  });
});
