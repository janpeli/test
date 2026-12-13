import { ChevronDown, ChevronRight } from "lucide-react";
import {
  contrastTextColor,
  GROUP_FILL_ALPHA,
  GROUP_HEADER_HEIGHT,
  hexToRgba,
  TABLE_WIDTH,
  type ContentBounds,
} from "@/lib/dbml/dbml-layout.core";
import { useDragDelta } from "./use-drag-delta";

// Below this, a pointer-down/up gesture on the header is treated as a click
// (toggle collapse) rather than a drag — lets a near-motionless click still
// register cleanly instead of committing a no-op position write.
const DRAG_CLICK_THRESHOLD_PX = 3;

// <input type="color"> only accepts lowercase #rrggbb; expand #rgb.
function toColorInputValue(hex: string): string {
  const clean = hex.replace(/^#/, "").toLowerCase();
  return `#${clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean}`;
}

type GroupBoxProps = {
  name: string;
  // Resolved display color (own `[color]` setting or the hashed fallback —
  // see groupColor in dbml-layout.core.ts).
  color: string;
  bounds: ContentBounds;
  collapsed: boolean;
  tableCount: number;
  viewRef: React.MutableRefObject<{ scale: number; x: number; y: number }>;
  onToggleCollapse: (name: string) => void;
  // Dragging the header moves every member table together, by the same
  // delta — see dbml-editor.tsx's handleGroupDragMove/End.
  onDragMove: (name: string, dx: number, dy: number) => void;
  onDragEnd: (name: string, dx: number, dy: number) => void;
  // Writes the group's `[color: ...]` DBML setting (dbml-source-edit.core.ts).
  onColorChange: (name: string, color: string) => void;
};

// Rendered before the table cards in DOM order so it sits behind them without
// needing an explicit z-index, and after the ref hit layer so its header wins
// over a ref crossing it. The box body ignores the pointer (only the header
// takes it), so refs stay hoverable inside the group. Collapsed groups render
// as a compact bar at the box's top-left corner instead of the full (padded)
// bounding box — their member tables aren't rendered at all while collapsed (see dbml-editor.tsx).
function GroupBox({
  name,
  color,
  bounds,
  collapsed,
  tableCount,
  viewRef,
  onToggleCollapse,
  onDragMove,
  onDragEnd,
  onColorChange,
}: GroupBoxProps) {
  const textColor = contrastTextColor(color) ?? "#ffffff";
  const box = collapsed
    ? { left: bounds.minX, top: bounds.minY, width: TABLE_WIDTH, height: GROUP_HEADER_HEIGHT }
    : { left: bounds.minX, top: bounds.minY, width: bounds.width, height: bounds.height };

  // A single pointer gesture is either a click (toggle) or a drag (move the
  // group) — decided by how far it actually moved, not by a separate native
  // click handler, so a real drag can never also fire the toggle.
  const drag = useDragDelta(
    viewRef,
    (dx, dy) => onDragMove(name, dx, dy),
    (dx, dy) => {
      if (Math.abs(dx) < DRAG_CLICK_THRESHOLD_PX && Math.abs(dy) < DRAG_CLICK_THRESHOLD_PX) {
        onToggleCollapse(name);
      } else {
        onDragEnd(name, dx, dy);
      }
    }
  );

  return (
    <div
      className="pointer-events-none absolute rounded-lg"
      style={{
        ...box,
        border: `2px solid ${color}`,
        backgroundColor: collapsed ? color : hexToRgba(color, GROUP_FILL_ALPHA) ?? undefined,
      }}
    >
      {/* Header band: full width, solid group color. Height (incl. the 2px
          border) matches GROUP_HEADER_HEIGHT, which the bounds reserve. */}
      <div
        className="group/header pointer-events-auto absolute -left-0.5 -right-0.5 -top-0.5 flex cursor-grab select-none items-center gap-1 rounded-t-lg px-2 text-[11px] font-semibold hover:brightness-110 active:cursor-grabbing"
        style={{
          height: GROUP_HEADER_HEIGHT,
          backgroundColor: color,
          color: textColor,
          borderRadius: collapsed ? "0.5rem" : undefined,
        }}
        title={collapsed ? "Click to expand, drag to move" : "Click to collapse, drag to move"}
        {...drag}
      >
        {collapsed ? (
          <ChevronRight className="h-3 w-3 shrink-0" />
        ) : (
          <ChevronDown className="h-3 w-3 shrink-0" />
        )}
        <span className="flex-1 truncate">{name}</span>
        <span
          className="shrink-0 rounded-full px-1.5 text-[10px] leading-4"
          style={{ backgroundColor: hexToRgba(textColor, 0.2) ?? undefined }}
          title={`${tableCount} table${tableCount === 1 ? "" : "s"}`}
        >
          {tableCount}
        </span>
        {/* The real <input type="color"> sits invisibly on top of the swatch
            and takes the click itself: the picker then anchors to the swatch
            (a hidden sr-only input sits at the header's flex start, so the
            popup opened far from the swatch on a wide group) and no
            programmatic input.click() is involved. */}
        <span
          className="relative h-3 w-3 shrink-0 rounded-full border opacity-0 transition-opacity group-hover/header:opacity-100 focus-within:opacity-100"
          style={{ backgroundColor: color, borderColor: textColor }}
          title="Group color"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <input
            type="color"
            value={toColorInputValue(color)}
            onChange={(e) => onColorChange(name, e.target.value)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            aria-label={`Color of group ${name}`}
          />
        </span>
      </div>
    </div>
  );
}

export default GroupBox;
