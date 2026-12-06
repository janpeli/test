import { useMemo } from "react";
import { parseDocument } from "yaml";
import {
  diffFields,
  type FieldChange,
  type FieldDiffSchema,
} from "@/lib/field-diff/field-diff.core";

/** Result of preparing a field diff for the HISTORY pane's Fields view. */
export interface FieldDiffState {
  /** The file is an object file with a usable plugin schema. */
  supported: boolean;
  /** Set when supported but the selected revisions can't be field-diffed. */
  unavailableReason?: string;
  /** The changes, once both sides are known and parse. */
  changes?: FieldChange[];
}

type Parsed = { ok: true; data: unknown } | { ok: false; reason: string };

/**
 * Parses one side. Empty / missing content (the file didn't exist at that
 * revision) is an empty object; anything but a YAML mapping is rejected.
 */
function parseSide(text: string | null, which: string): Parsed {
  if (text === null || text.trim() === "") return { ok: true, data: null };
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    return { ok: false, reason: `The ${which} version is not valid YAML` };
  }
  const data: unknown = doc.toJS();
  if (data !== null && (typeof data !== "object" || Array.isArray(data))) {
    return { ok: false, reason: `The ${which} version is not a YAML object` };
  }
  return { ok: true, data };
}

/** Parses the plugin's YAML schema; null when unusable (never reports errors). */
function parseSchema(yamlSchema: string): FieldDiffSchema | null {
  if (!yamlSchema) return null;
  try {
    const doc = parseDocument(yamlSchema);
    if (doc.errors.length > 0) return null;
    const schema: unknown = doc.toJS();
    return schema && typeof schema === "object" && !Array.isArray(schema)
      ? (schema as FieldDiffSchema)
      : null;
  } catch {
    return null;
  }
}

/**
 * Field-level diff of the two sides currently compared in the HISTORY pane.
 *
 * - `isObjectFile` + a parseable `yamlSchema` (from `selectSchemaByFileId`)
 *   make the Fields view *supported*.
 * - `sides` is undefined while the revision contents are loading (or nothing
 *   is selected); `null` content = file absent at that revision.
 * - Parsing and diffing only run when `enabled` (Fields is the preferred
 *   view and the pane is visible), so the Text view pays nothing.
 */
export function useFieldDiff(opts: {
  enabled: boolean;
  isObjectFile: boolean;
  yamlSchema: string;
  sides: { original: string | null; modified: string | null } | undefined;
}): FieldDiffState {
  const { enabled, isObjectFile, yamlSchema, sides } = opts;
  const schema = useMemo(
    () => (isObjectFile ? parseSchema(yamlSchema) : null),
    [isObjectFile, yamlSchema]
  );
  const supported = schema !== null;
  const original = sides?.original;
  const modified = sides?.modified;
  const hasSides = sides !== undefined;

  return useMemo((): FieldDiffState => {
    if (!supported) return { supported: false };
    if (!enabled || !hasSides) return { supported: true };
    const before = parseSide(original ?? null, "older");
    if (!before.ok) return { supported: true, unavailableReason: before.reason };
    const after = parseSide(modified ?? null, "newer");
    if (!after.ok) return { supported: true, unavailableReason: after.reason };
    return { supported: true, changes: diffFields(before.data, after.data, schema) };
  }, [supported, enabled, hasSides, original, modified, schema]);
}
