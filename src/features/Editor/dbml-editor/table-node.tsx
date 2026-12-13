import { useRef, useState } from "react";
import { KeyRound, Link2, StickyNote } from "lucide-react";
import type { DbmlColumn, DbmlTable } from "@/lib/dbml/dbml-parser.core";
import {
  TABLE_HEADER_HEIGHT,
  TABLE_ROW_HEIGHT,
  TABLE_WIDTH,
  columnKey,
  contrastTextColor,
  visibleColumns,
} from "@/lib/dbml/dbml-layout.core";
import type { TablePosition } from "@/lib/dbml/dbml-layout.core";
import { useDragDelta } from "./use-drag-delta";

type TableNodeProps = {
  table: DbmlTable;
  position: TablePosition;
  fkColumns: Set<string>;
  // When true, only PK/FK columns are rendered (see visibleColumns — a ref's
  // columns are always either the PK or the FK side, so this never hides an
  // edge's anchor column).
  showOnlyPkFk: boolean;
  // Search highlight: null when no search is active, otherwise whether this
  // table matches — non-matches render dimmed rather than being hidden.
  matchesSearch: boolean | null;
  viewRef: React.MutableRefObject<{ scale: number; x: number; y: number }>;
  // Fired continuously while dragging, with the delta from drag-start, so
  // ref lines can track live.
  onDragMove: (tableName: string, dx: number, dy: number) => void;
  // Fired once on release, with the final delta, so the caller persists it.
  onDragEnd: (tableName: string, dx: number, dy: number) => void;
  // Fired when the header color swatch changes — edits the table's own
  // `[headercolor: ...]` DBML source setting (see dbml-source-edit.core.ts).
  onHeaderColorChange: (tableName: string, color: string) => void;
  // Ref-endpoint columns to emphasise (see highlightFor), keyed by columnKey.
  highlightedColumns: Set<string>;
  // True while this card is the hover source: raised above its neighbours
  // (so the column tooltip isn't covered) and outlined.
  hovered: boolean;
  onHoverChange: (tableName: string, hovered: boolean) => void;
};

function TableNode({
  table,
  position,
  fkColumns,
  showOnlyPkFk,
  matchesSearch,
  viewRef,
  onDragMove,
  onDragEnd,
  onHeaderColorChange,
  highlightedColumns,
  hovered,
  onHoverChange,
}: TableNodeProps) {
  const [hoveredColumn, setHoveredColumn] = useState<{ col: DbmlColumn; row: number } | null>(
    null
  );
  const columns = visibleColumns(table, fkColumns, showOnlyPkFk);
  const colorInputRef = useRef<HTMLInputElement>(null);
  const drag = useDragDelta(
    viewRef,
    (dx, dy) => onDragMove(table.name, dx, dy),
    (dx, dy) => onDragEnd(table.name, dx, dy)
  );

  const headerTextColor = table.headerColor ? contrastTextColor(table.headerColor) : null;

  return (
    <div
      className="absolute rounded-md border border-border bg-card shadow-md text-[11px] transition-opacity"
      style={{
        left: position.x,
        top: position.y,
        width: TABLE_WIDTH,
        opacity: matchesSearch === false ? 0.35 : 1,
        zIndex: hovered ? 20 : undefined,
        boxShadow: hovered ? "0 0 0 2px hsl(var(--primary) / 0.6)" : undefined,
      }}
      onPointerEnter={() => onHoverChange(table.name, true)}
      onPointerLeave={() => {
        setHoveredColumn(null);
        onHoverChange(table.name, false);
      }}
    >
      <div
        className="flex items-center gap-1 rounded-t-md px-2 font-semibold border-b border-border truncate cursor-grab active:cursor-grabbing select-none"
        style={{
          height: TABLE_HEADER_HEIGHT,
          backgroundColor: table.headerColor ?? undefined,
          color: headerTextColor ?? undefined,
        }}
        title={table.name}
        {...drag}
      >
        <span className={`truncate flex-1 ${headerTextColor ? "" : "text-card-foreground"}`}>
          {table.schemaName !== "public" && (
            <span className="font-normal opacity-70">{table.schemaName}.</span>
          )}
          {table.tableName}
        </span>
        {table.note && (
          <span title={table.note} className="shrink-0 opacity-70">
            <StickyNote className="h-3 w-3" />
          </span>
        )}
        <button
          type="button"
          className="h-3 w-3 shrink-0 rounded-full border border-current/40"
          style={{ backgroundColor: table.headerColor ?? "transparent" }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            colorInputRef.current?.click();
          }}
          title="Table header color"
        />
        <input
          ref={colorInputRef}
          type="color"
          value={table.headerColor ?? "#94a3b8"}
          onChange={(e) => onHeaderColorChange(table.name, e.target.value)}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
        />
      </div>
      <div>
        {columns.map((col, row) => {
          const highlighted = highlightedColumns.has(columnKey(table.name, col.name));
          return (
          <div
            key={col.name}
            className="flex items-center gap-1.5 px-2 border-b border-border/50 last:border-b-0 hover:bg-accent"
            style={{
              height: TABLE_ROW_HEIGHT,
              backgroundColor: highlighted ? "hsl(var(--primary) / 0.15)" : undefined,
            }}
            onPointerEnter={() => setHoveredColumn({ col, row })}
            onPointerLeave={() => setHoveredColumn(null)}
          >
            {col.pk ? (
              <KeyRound className="h-3 w-3 shrink-0 text-amber-500" />
            ) : fkColumns.has(col.name) ? (
              <Link2 className="h-3 w-3 shrink-0 text-muted-foreground" />
            ) : (
              <span className="w-3 shrink-0" />
            )}
            <span className={`truncate flex-1 ${highlighted ? "font-semibold" : ""}`}>
              {col.name}
            </span>
            {col.notNull && !col.pk && (
              <span className="shrink-0 text-[9px] text-muted-foreground" title="Not null">
                NN
              </span>
            )}
            <span className="truncate text-muted-foreground">{col.type}</span>
          </div>
          );
        })}
      </div>
      {hoveredColumn && <ColumnTooltip col={hoveredColumn.col} row={hoveredColumn.row} />}
    </div>
  );
}

// dbdiagram-style column details, shown beside the card while a row is
// hovered. Lives inside the pan/zoom layer so it scales and moves with the
// card; the hovered card is raised (zIndex) so neighbours don't cover it.
function ColumnTooltip({ col, row }: { col: DbmlColumn; row: number }) {
  const flags = [
    col.pk && "primary key",
    col.notNull && "not null",
    col.unique && "unique",
    col.increment && "increment",
  ].filter(Boolean) as string[];
  return (
    <div
      className="pointer-events-none absolute rounded-md border border-border bg-popover px-2.5 py-1.5 text-[11px] text-popover-foreground shadow-lg"
      style={{
        left: TABLE_WIDTH + 8,
        top: TABLE_HEADER_HEIGHT + row * TABLE_ROW_HEIGHT - 4,
        minWidth: 160,
        maxWidth: 280,
      }}
    >
      <div className="flex items-baseline gap-2">
        <span className="font-semibold">{col.name}</span>
        <span className="text-muted-foreground">{col.type}</span>
      </div>
      {flags.length > 0 && <div className="text-muted-foreground">{flags.join(" · ")}</div>}
      {col.default != null && (
        <div className="text-muted-foreground">
          default: <span className="text-popover-foreground">{col.default}</span>
        </div>
      )}
      {col.note && (
        <div className="mt-1 whitespace-pre-wrap border-t border-border pt-1">{col.note}</div>
      )}
    </div>
  );
}

export default TableNode;
