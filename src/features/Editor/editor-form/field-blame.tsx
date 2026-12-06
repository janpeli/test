import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { GitBlameLine } from "electron/src/project";
import { useFileBlame } from "@/API/blame-api/use-file-blame";
import {
  buildFieldBlame,
  isUncommitted,
  shortHash,
} from "@/lib/blame/blame.core";
import { absoluteDate, relativeDate } from "@/lib/relative-date.core";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type FieldBlameValue = {
  // Form field path (zodKey, e.g. "general.name") → most recent blame entry
  // among the YAML lines that field occupies in the blamed file.
  byPath: Map<string, GitBlameLine>;
  // Buffer differs from the blamed (saved) file — indicators are dimmed.
  stale: boolean;
};

// null when Blame is off (or not fetched yet): indicators render nothing.
const FieldBlameContext = createContext<FieldBlameValue | null>(null);

/**
 * Supplies per-field "last changed" data to the form. The path→line mapping
 * runs against the blamed text itself (not the buffer), so it stays correct
 * by field path even while the buffer has unsaved edits; it is recomputed only
 * when a new blame arrives.
 */
export function FieldBlameProvider({
  fileId,
  content,
  children,
}: {
  fileId: string;
  content: string | undefined;
  children: ReactNode;
}) {
  const { enabled, lines, stale } = useFileBlame(fileId, content);
  const byPath = useMemo(
    () => (enabled && lines ? buildFieldBlame(lines) : null),
    [enabled, lines]
  );
  const value = useMemo(
    () => (byPath ? { byPath, stale } : null),
    [byPath, stale]
  );
  return (
    <FieldBlameContext.Provider value={value}>
      {children}
    </FieldBlameContext.Provider>
  );
}

/**
 * Subtle "last changed" marker next to a field label / section title, with
 * author, date, commit and summary in a tooltip. Renders nothing when Blame is
 * off or the path has no YAML lines (e.g. a field absent from the file).
 */
export function FieldBlameIndicator({
  zodKey,
  className,
}: {
  zodKey: string;
  className?: string;
}) {
  const ctx = useContext(FieldBlameContext);
  const entry = ctx?.byPath.get(zodKey);
  if (!ctx || !entry) return null;

  const uncommitted = isUncommitted(entry.hash);
  const short = uncommitted ? "uncommitted" : relativeDate(entry.date);
  const label = uncommitted
    ? "Not committed"
    : `Last changed ${relativeDate(entry.date)} by ${entry.author}`;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "field-blame-indicator shrink-0 cursor-default select-none whitespace-nowrap text-[10px] font-normal normal-case tracking-normal italic leading-none",
            uncommitted ? "text-destructive/70" : "text-muted-foreground/70",
            ctx.stale && "opacity-50",
            className
          )}
          data-blame-field={zodKey}
          data-blame-hash={entry.hash}
          aria-label={label}
        >
          {short}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-sm">
        {uncommitted ? (
          <p>Not committed — changed in the working tree since the last commit</p>
        ) : (
          <>
            <p>
              <span className="font-medium">{entry.author}</span> ·{" "}
              {absoluteDate(entry.date)}
            </p>
            <p>
              <span className="font-mono">{shortHash(entry.hash)}</span>{" "}
              {entry.summary}
            </p>
          </>
        )}
        {ctx.stale && (
          <p className="mt-1 italic opacity-80">
            Out of date with unsaved edits — save to refresh
          </p>
        )}
      </TooltipContent>
    </Tooltip>
  );
}
