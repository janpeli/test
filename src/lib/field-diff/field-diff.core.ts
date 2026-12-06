/**
 * Structured, field-level diff of two versions of a model object's data (the
 * parsed YAML of an object file), labelled through the plugin's JSON Schema.
 * Used by the HISTORY pane's "Fields" view.
 *
 * Semantics:
 * - Leaves (scalars, arrays of scalars, `$reference` / `$sub_reference` nodes)
 *   are compared by value. Reference nodes are reported as their id.
 * - "Empty" values (`undefined`, `null`, `""`, `[]`, `{}`) are equivalent: a
 *   field going from absent to `""` (what the form writes for an untouched
 *   field) is not a change. A non-empty value appearing is "added", one
 *   disappearing is "removed".
 * - Arrays of objects (table columns, constraints, keys, …) are matched by a
 *   stable key (see {@link itemKeyCandidates}) and fall back to index. Matched
 *   items are diffed field by field; unmatched ones are one "added"/"removed"
 *   change each; a changed order is one "reordered" change for the array.
 * - Labels use the schema `title`s along the path (falling back to the raw
 *   key); array items are labelled by their key value (or `#n`, 1-based).
 *
 * Dependency-free (no app/yaml/monaco imports) — see field-diff.core.test.ts.
 */

/** The subset of a plugin JSON Schema the diff reads. Unknown keys ignored. */
export interface FieldDiffSchema {
  title?: string;
  type?: string;
  format?: string;
  properties?: Record<string, FieldDiffSchema | undefined>;
  items?: FieldDiffSchema | FieldDiffSchema[];
  required?: string[];
  /** Plugin extension on array `items`: the property that identifies an item. */
  Unique_properties?: string[];
}

export type FieldPath = (string | number)[];

export type FieldChangeKind = "added" | "removed" | "changed" | "reordered";

export interface FieldChange {
  /**
   * Data path of the field. Array indexes are those in the *new* data, except
   * for a removed item (index in the old data).
   */
  path: FieldPath;
  /** Human label segments along the path, e.g. ["Columns", "id", "Datatype"]. */
  labels: string[];
  /** `labels` joined with " › ". */
  label: string;
  kind: FieldChangeKind;
  /**
   * Old / new value (absent for added / removed). Reference nodes are replaced
   * by their id; for "reordered" these are the item labels in old / new order.
   */
  before?: unknown;
  after?: unknown;
}

export interface FieldDiffOptions {
  /**
   * Extra candidate key properties for matching array items, tried after the
   * schema's `Unique_properties` and before the built-in candidates.
   */
  keyCandidates?: string[];
}

export const LABEL_SEPARATOR = " › ";

type PlainObject = Record<string, unknown>;

const isPlainObject = (v: unknown): v is PlainObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * True for undefined, null, "", [] and objects whose fields are all empty
 * (e.g. `{}` or `{ $reference: "" }`) — values the form treats as unset.
 */
export function isEmptyValue(v: unknown): boolean {
  if (v === undefined || v === null || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  if (isPlainObject(v)) return Object.values(v).every(isEmptyValue);
  return false;
}

/**
 * Replaces `{ $reference: id }` by `id` and `{ $sub_reference: x }` by `x`
 * (recursively inside arrays/objects), so values read as the ids a user sees.
 */
export function normalizeReferences(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(normalizeReferences);
  if (isPlainObject(v)) {
    if ("$reference" in v) return normalizeReferences(v.$reference);
    if ("$sub_reference" in v) return normalizeReferences(v.$sub_reference);
    const out: PlainObject = {};
    for (const [k, val] of Object.entries(v)) out[k] = normalizeReferences(val);
    return out;
  }
  return v;
}

/** Structural equality where all empty values are equal (see isEmptyValue). */
export function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const ea = isEmptyValue(a);
  const eb = isEmptyValue(b);
  if (ea || eb) return ea && eb;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((x, i) => valuesEqual(x, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) if (!valuesEqual(a[k], b[k])) return false;
    return true;
  }
  // NaN-safe for completeness; YAML numbers are otherwise compared strictly.
  return Number.isNaN(a) && Number.isNaN(b);
}

const isScalar = (v: unknown) =>
  v === null || (typeof v !== "object" && typeof v !== "function");

/**
 * A value compared as a whole rather than descended into: scalars and arrays
 * without object items (tags, sub-reference id lists). Runs on data whose
 * reference nodes were already replaced by their ids.
 */
function isLeaf(v: unknown): boolean {
  if (isScalar(v)) return true;
  if (Array.isArray(v)) return !v.some(isPlainObject);
  return false;
}

const childSchema = (
  schema: FieldDiffSchema | undefined,
  key: string
): FieldDiffSchema | undefined => {
  const s = schema?.properties?.[key];
  return isPlainObject(s) ? s : undefined;
};

const itemSchema = (
  schema: FieldDiffSchema | undefined
): FieldDiffSchema | undefined => {
  const items = schema?.items;
  if (Array.isArray(items)) return isPlainObject(items[0]) ? items[0] : undefined;
  return isPlainObject(items) ? items : undefined;
};

const labelFor = (schema: FieldDiffSchema | undefined, key: string) =>
  typeof schema?.title === "string" && schema.title.trim() !== ""
    ? schema.title
    : key;

/** Built-in key candidates tried after schema-declared ones. */
const DEFAULT_KEY_CANDIDATES = ["name", "id", "general.name"];

/**
 * Ordered candidate key properties for the items of an array: the schema's
 * `Unique_properties`, caller extras, `name` / `id` / `general.name`, the
 * schema's `required` properties, then any `*_name` property present in the
 * data. A candidate is used only if it identifies every item on both sides
 * (see {@link findItemKey}).
 */
export function itemKeyCandidates(
  items: FieldDiffSchema | undefined,
  data: readonly unknown[],
  extra: readonly string[] = []
): string[] {
  const out: string[] = [];
  const add = (k: unknown) => {
    if (typeof k === "string" && k !== "" && !out.includes(k)) out.push(k);
  };
  items?.Unique_properties?.forEach(add);
  extra.forEach(add);
  DEFAULT_KEY_CANDIDATES.forEach(add);
  items?.required?.forEach(add);
  for (const item of data) {
    if (!isPlainObject(item)) continue;
    for (const k of Object.keys(item)) if (k.endsWith("_name")) add(k);
  }
  return out;
}

/** Reads a dotted property path (`general.name`) from an item. */
function readKeyPath(item: unknown, keyPath: string): unknown {
  let cur: unknown = item;
  for (const part of keyPath.split(".")) {
    if (!isPlainObject(cur)) return undefined;
    cur = cur[part];
  }
  return cur;
}

/** Item identity under `keyPath` as a string, or undefined if not usable. */
function keyValue(item: unknown, keyPath: string): string | undefined {
  const v = normalizeReferences(readKeyPath(item, keyPath));
  if (typeof v === "string") return v.trim() === "" ? undefined : v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return undefined;
}

const keysUnique = (items: readonly unknown[], keyPath: string) => {
  const seen = new Set<string>();
  for (const item of items) {
    const k = keyValue(item, keyPath);
    if (k === undefined || seen.has(k)) return false;
    seen.add(k);
  }
  return true;
};

/**
 * The first candidate key property that is present, non-empty and unique on
 * every item of both arrays (each side checked on its own), or undefined
 * (→ match by index).
 */
export function findItemKey(
  before: readonly unknown[],
  after: readonly unknown[],
  items: FieldDiffSchema | undefined,
  extra: readonly string[] = []
): string | undefined {
  const all = [...before, ...after];
  if (all.length === 0) return undefined;
  return itemKeyCandidates(items, all, extra).find(
    (k) => keysUnique(before, k) && keysUnique(after, k)
  );
}

/**
 * True when the common items appear in a different relative order. Only the
 * keys present on both sides count, so adding/removing never reads as a move.
 */
function orderChanged(beforeKeys: string[], afterKeys: string[]): boolean {
  const afterSet = new Set(afterKeys);
  const beforeSet = new Set(beforeKeys);
  const a = beforeKeys.filter((k) => afterSet.has(k));
  const b = afterKeys.filter((k) => beforeSet.has(k));
  return a.some((k, i) => k !== b[i]);
}

interface Ctx {
  out: FieldChange[];
  extraKeys: readonly string[];
}

function push(
  ctx: Ctx,
  kind: FieldChangeKind,
  path: FieldPath,
  labels: string[],
  before: unknown,
  after: unknown
) {
  const change: FieldChange = {
    path,
    labels,
    label: labels.join(LABEL_SEPARATOR),
    kind,
  };
  if (kind !== "added") change.before = before;
  if (kind !== "removed") change.after = after;
  ctx.out.push(change);
}

function walk(
  ctx: Ctx,
  before: unknown,
  after: unknown,
  path: FieldPath,
  labels: string[],
  schema: FieldDiffSchema | undefined
): void {
  if (valuesEqual(before, after)) return;
  const bEmpty = isEmptyValue(before);
  const aEmpty = isEmptyValue(after);

  // Descend into plain objects (sections, nested groups), treating a missing
  // side as {} so each leaf is reported with its own label.
  const bObj = bEmpty || isPlainObject(before);
  const aObj = aEmpty || isPlainObject(after);
  if (bObj && aObj && (isPlainObject(before) || isPlainObject(after))) {
    walkObject(ctx, before, after, path, labels, schema);
    return;
  }

  const bArr = bEmpty || (Array.isArray(before) && !isLeaf(before));
  const aArr = aEmpty || (Array.isArray(after) && !isLeaf(after));
  if (bArr && aArr && (Array.isArray(before) || Array.isArray(after))) {
    walkArray(
      ctx,
      Array.isArray(before) ? before : [],
      Array.isArray(after) ? after : [],
      path,
      labels,
      schema
    );
    return;
  }

  const kind: FieldChangeKind = bEmpty ? "added" : aEmpty ? "removed" : "changed";
  push(ctx, kind, path, labels, before, after);
}

function walkObject(
  ctx: Ctx,
  before: unknown,
  after: unknown,
  path: FieldPath,
  labels: string[],
  schema: FieldDiffSchema | undefined
) {
  const b = isPlainObject(before) ? before : {};
  const a = isPlainObject(after) ? after : {};
  // Schema order first (matches the form), then unknown keys in data order.
  const keys: string[] = [];
  const add = (k: string) => {
    if (!keys.includes(k)) keys.push(k);
  };
  Object.keys(schema?.properties ?? {}).forEach(add);
  Object.keys(a).forEach(add);
  Object.keys(b).forEach(add);
  for (const key of keys) {
    if (!(key in a) && !(key in b)) continue;
    const s = childSchema(schema, key);
    walk(ctx, b[key], a[key], [...path, key], [...labels, labelFor(s, key)], s);
  }
}

function walkArray(
  ctx: Ctx,
  before: unknown[],
  after: unknown[],
  path: FieldPath,
  labels: string[],
  schema: FieldDiffSchema | undefined
) {
  const items = itemSchema(schema);
  const keyPath = findItemKey(before, after, items, ctx.extraKeys);

  if (keyPath === undefined) {
    // Index matching: pairwise diff, the tail is added/removed.
    const n = Math.max(before.length, after.length);
    for (let i = 0; i < n; i++) {
      walk(ctx, before[i], after[i], [...path, i], [...labels, `#${i + 1}`], items);
    }
    return;
  }

  const beforeKeys = before.map((it) => keyValue(it, keyPath) as string);
  const afterKeys = after.map((it) => keyValue(it, keyPath) as string);
  const beforeIndex = new Map(beforeKeys.map((k, i) => [k, i]));
  const afterSet = new Set(afterKeys);

  if (orderChanged(beforeKeys, afterKeys)) {
    push(ctx, "reordered", path, labels, beforeKeys, afterKeys);
  }
  // New order first (matched + added), then removed items in old order.
  afterKeys.forEach((key, i) => {
    const j = beforeIndex.get(key);
    const itemLabels = [...labels, key];
    if (j === undefined) {
      push(ctx, "added", [...path, i], itemLabels, undefined, after[i]);
    } else {
      walk(ctx, before[j], after[i], [...path, i], itemLabels, items);
    }
  });
  beforeKeys.forEach((key, j) => {
    if (!afterSet.has(key)) {
      push(ctx, "removed", [...path, j], [...labels, key], before[j], undefined);
    }
  });
}

/**
 * Field-level changes from `oldData` to `newData` (parsed object data; a
 * missing side — e.g. the file did not exist — may be passed as null/{}).
 * `schema` is the object type's JSON Schema (for labels and item keys); the
 * diff works without it, labelling with raw keys.
 */
export function diffFields(
  oldData: unknown,
  newData: unknown,
  schema?: FieldDiffSchema | null,
  options: FieldDiffOptions = {}
): FieldChange[] {
  const ctx: Ctx = { out: [], extraKeys: options.keyCandidates ?? [] };
  // Reference nodes become their ids up front, so they compare (and an empty
  // `{ $reference: "" }` counts as unset) like any other leaf.
  walk(
    ctx,
    normalizeReferences(oldData),
    normalizeReferences(newData),
    [],
    [],
    schema ?? undefined
  );
  return ctx.out;
}

/** Changes of one top-level section (first path segment). */
export interface FieldChangeGroup {
  /** First path segment (`""` for a change at the root). */
  key: string;
  /** Section label (schema title or key). */
  label: string;
  changes: FieldChange[];
}

/**
 * Groups changes by top-level section, keeping first-seen order. Each
 * change's `labels[0]` names its section; root-level changes form a group
 * with key `""`.
 */
export function groupBySection(changes: readonly FieldChange[]): FieldChangeGroup[] {
  const groups: FieldChangeGroup[] = [];
  const byKey = new Map<string, FieldChangeGroup>();
  for (const change of changes) {
    const key = change.path.length > 0 ? String(change.path[0]) : "";
    let group = byKey.get(key);
    if (!group) {
      group = { key, label: change.labels[0] ?? key, changes: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.changes.push(change);
  }
  return groups;
}

/**
 * One-line text for a change value: strings as-is, scalars via String(),
 * arrays of scalars comma-separated, objects as compact `key: value` pairs
 * (empty fields omitted). `"—"` for an empty value.
 */
export function formatFieldValue(value: unknown): string {
  const v = normalizeReferences(value);
  if (isEmptyValue(v)) return "—";
  if (typeof v === "string") return v;
  if (isScalar(v)) return String(v);
  if (Array.isArray(v)) {
    return v.every(isScalar)
      ? v.map((x) => (isEmptyValue(x) ? "—" : String(x))).join(", ")
      : `[${v.map(formatFieldValue).join("; ")}]`;
  }
  if (isPlainObject(v)) {
    const parts = Object.entries(v)
      .filter(([, val]) => !isEmptyValue(val))
      .map(([k, val]) => `${k}: ${formatFieldValue(val)}`);
    return parts.length > 0 ? `{ ${parts.join(", ")} }` : "—";
  }
  return String(v);
}

/** Truncates to `max` characters with an ellipsis (full text kept by caller). */
export function truncateText(text: string, max: number): string {
  if (max <= 0) return "";
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;
}
