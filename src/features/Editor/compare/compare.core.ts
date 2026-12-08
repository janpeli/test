/**
 * Pure logic of the COMPARE pane (compare-editor.tsx): what the open file is
 * compared against, labels, and persisted toolbar preferences. No app/store/
 * Monaco imports so it can be unit-tested in isolation.
 */

/**
 * The left ("original") side of a comparison; the right side is always the
 * open file's live content.
 * - `file`  — another project file (its live content when open, else disk)
 * - `saved` — this file's own last-saved version on disk (unsaved changes)
 * - `text`  — a captured text snapshot (clipboard)
 */
export type CompareTarget =
  | { kind: "file"; fileId: string }
  | { kind: "saved" }
  | { kind: "text"; text: string; label: string };

/** Last path segment of a project-relative id ("a/b/c.yaml" → "c.yaml"). */
export function baseName(id: string): string {
  const parts = id.split(/[\\/]/);
  return parts[parts.length - 1] || id;
}

/** Short human label of the left side, e.g. for the toolbar. */
export function compareTargetLabel(target: CompareTarget | undefined): string {
  if (!target) return "";
  switch (target.kind) {
    case "file":
      return baseName(target.fileId);
    case "saved":
      return "Saved version";
    case "text":
      return target.label;
  }
}

/** True when two targets describe the same comparison. */
export function sameTarget(
  a: CompareTarget | undefined,
  b: CompareTarget | undefined
): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === "file" && b.kind === "file") return a.fileId === b.fileId;
  if (a.kind === "text" && b.kind === "text")
    return a.text === b.text && a.label === b.label;
  return true;
}

/**
 * "Compare with Selected" is offered on `fileId` only when another file has
 * been selected for compare.
 */
export function canCompareWithSelected(
  selectedId: string | undefined,
  fileId: string
): selectedId is string {
  return !!selectedId && selectedId !== fileId;
}

/** "No differences" / "1 difference" / "3 differences". */
export function differenceSummary(count: number | undefined): string {
  if (count === undefined) return "";
  if (count === 0) return "No differences";
  return count === 1 ? "1 difference" : `${count} differences`;
}

/**
 * `activeViews` without `view`. Falls back to `fallback` when nothing would
 * be left (an editor must always show a view).
 */
export function withoutView<T>(
  activeViews: readonly T[],
  view: T,
  fallback: T
): T[] {
  const rest = activeViews.filter((v) => v !== view);
  return rest.length > 0 ? rest : [fallback];
}

const IGNORE_WS_KEY = "compare-ignore-whitespace";

/** Persisted "ignore leading/trailing whitespace" preference (default off). */
export function readIgnoreWhitespace(
  storage: Pick<Storage, "getItem"> | undefined
): boolean {
  try {
    return storage?.getItem(IGNORE_WS_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeIgnoreWhitespace(
  storage: Pick<Storage, "setItem"> | undefined,
  value: boolean
): void {
  try {
    storage?.setItem(IGNORE_WS_KEY, String(value));
  } catch {
    // ignore (private mode / quota)
  }
}
