import { useMemo } from "react";
import {
  LABEL_SEPARATOR,
  formatFieldValue,
  groupBySection,
  truncateText,
  type FieldChange,
  type FieldChangeKind,
} from "@/lib/field-diff/field-diff.core";

/** Longest value shown inline; the full text is in the tooltip. */
const MAX_VALUE_CHARS = 160;

const KIND_STYLE: Record<FieldChangeKind, { mark: string; text: string; row: string; name: string }> = {
  added: {
    mark: "+",
    text: "text-green-700 dark:text-green-400",
    row: "bg-green-500/5",
    name: "Added",
  },
  removed: {
    mark: "−",
    text: "text-red-700 dark:text-red-400",
    row: "bg-red-500/5",
    name: "Removed",
  },
  changed: {
    mark: "~",
    text: "text-amber-700 dark:text-amber-400",
    row: "",
    name: "Changed",
  },
  reordered: {
    mark: "⇅",
    text: "text-blue-700 dark:text-blue-400",
    row: "",
    name: "Reordered",
  },
};

function Value({ value, struck }: { value: unknown; struck?: boolean }) {
  const full = formatFieldValue(value);
  const shown = truncateText(full, MAX_VALUE_CHARS);
  return (
    <span
      className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${
        struck ? "line-through text-muted-foreground" : "text-foreground"
      }`}
      title={shown !== full ? full : undefined}
    >
      {shown}
    </span>
  );
}

function ChangeRow({ change }: { change: FieldChange }) {
  const style = KIND_STYLE[change.kind];
  // The section is the group header; show the rest of the path here.
  const rest = change.labels.slice(1).join(LABEL_SEPARATOR);
  const label =
    change.kind === "reordered" && rest === "" ? "Order" : rest || change.label || "Value";
  return (
    <div
      className={`flex items-start gap-2 px-3 py-1 border-b border-border/60 ${style.row}`}
    >
      <span
        className={`font-mono w-[1.25rem] shrink-0 text-center ${style.text}`}
        title={style.name}
        aria-label={style.name}
      >
        {style.mark}
      </span>
      <span
        className="w-[38%] shrink-0 truncate text-muted-foreground"
        title={change.label}
      >
        {label}
      </span>
      <span className="flex-1 min-w-0">
        {change.kind === "added" && <Value value={change.after} />}
        {change.kind === "removed" && <Value value={change.before} struck />}
        {(change.kind === "changed" || change.kind === "reordered") && (
          <>
            <Value value={change.before} struck />
            <span className="mx-1.5 text-muted-foreground">→</span>
            <Value value={change.after} />
          </>
        )}
      </span>
    </div>
  );
}

type FieldDiffViewProps = {
  /** undefined = not computed yet (loading / nothing selected). */
  changes: FieldChange[] | undefined;
  /** Shown when `changes` is undefined. */
  placeholder: string;
};

/**
 * The HISTORY pane's Fields view: field-level changes grouped by top-level
 * section (schema titles), coloured by kind, before → after.
 */
export function FieldDiffView({ changes, placeholder }: FieldDiffViewProps) {
  const groups = useMemo(() => (changes ? groupBySection(changes) : []), [changes]);

  if (!changes) {
    return (
      <div className="flex-1 px-3 py-4 text-xs text-muted-foreground">{placeholder}</div>
    );
  }
  if (changes.length === 0) {
    return (
      <div className="flex-1 px-3 py-4 text-xs text-muted-foreground">
        No field changes
        <span className="block mt-1 text-[11px]">
          The data is identical — only formatting, comments or empty fields differ.
          Switch to Text to see the raw diff.
        </span>
      </div>
    );
  }
  return (
    <div className="flex-1 overflow-auto text-xs">
      {groups.map((group) => (
        <section key={group.key}>
          <div className="sticky top-0 z-[1] flex items-center gap-2 px-3 py-1 border-b bg-muted font-medium">
            <span className="truncate">{group.label || "Object"}</span>
            <span className="text-muted-foreground font-normal">
              {group.changes.length}
            </span>
          </div>
          {group.changes.map((change, i) => (
            <ChangeRow key={`${change.path.join("\0")}\0${change.kind}\0${i}`} change={change} />
          ))}
        </section>
      ))}
    </div>
  );
}
