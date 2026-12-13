import { useMemo } from "react";
import {
  cardinalityLabelPosition,
  crowFootMarker,
  type ContentBounds,
  type CrowFootEnd,
  type RefEdgeEnd,
  type RoutedRef,
} from "@/lib/dbml/dbml-layout.core";

type EdgeLayerProps = {
  // Routed once in dbml-editor.tsx (routeRefs) and shared by both layers.
  // Refs touching a table hidden by a collapsed group are already left out.
  routed: RoutedRef[];
  bounds: ContentBounds;
  // "lines" draws the visible refs above the table cards; "hit" draws only
  // the wide transparent hover targets, BELOW the cards, so a line crossing
  // a card never steals the card's drag or hover.
  layer: "lines" | "hit";
  // Refs emphasised by the current hover (a ref itself, or every ref of a
  // hovered table) — see highlightFor in dbml-layout.core.ts.
  highlightedRefIds: Set<string>;
  // The ref directly under the pointer (not one highlighted via a hovered
  // table) — only it gets the "1" / "*" end labels, so a busy table doesn't
  // fill up with text.
  hoveredRefId: string | null;
  onRefHover: (refId: string | null, clientX?: number, clientY?: number) => void;
};

const NORMAL_STROKE = "hsl(var(--muted-foreground) / 0.8)";
const HIGHLIGHT_STROKE = "hsl(var(--primary))";

// Ref lines are drawn as SVG overlays sharing the same untransformed
// coordinate space as the table cards (all absolutely positioned inside
// dbml-editor.tsx's pan/zoom transform div). The root <svg> ignores the
// pointer; in the "hit" layer each ref's wide transparent path opts back in
// (`pointer-events: stroke`). That layer sits under the cards and notes, so
// refs are hoverable only where they run over empty canvas or group boxes.
function EdgeLayer({
  routed,
  bounds,
  layer,
  highlightedRefIds,
  hoveredRefId,
  onRefHover,
}: EdgeLayerProps) {
  // Highlighted refs last, so they paint over the crossing normal ones.
  const ordered = useMemo(
    () =>
      [...routed].sort(
        (a, b) => Number(highlightedRefIds.has(a.ref.id)) - Number(highlightedRefIds.has(b.ref.id))
      ),
    [routed, highlightedRefIds]
  );

  const width = bounds.minX + bounds.width;
  const height = bounds.minY + bounds.height;
  const anyHighlight = highlightedRefIds.size > 0;

  // Crow's-foot end marker (see crowFootMarker). Never dashed, even while
  // the line itself animates; the circle is filled with the canvas color so
  // the line doesn't show through it.
  const marker = (end: RefEdgeEnd, kind: CrowFootEnd, color: string, width: number) => {
    const m = crowFootMarker(end, kind);
    return (
      <>
        <path d={m.path} fill="none" strokeWidth={width} style={{ stroke: color }} />
        {m.circle && (
          <circle
            cx={m.circle.cx}
            cy={m.circle.cy}
            r={m.circle.r}
            strokeWidth={width}
            style={{ stroke: color, fill: "hsl(var(--background))" }}
          />
        )}
      </>
    );
  };

  // "1" / "*" for a hovered ref end, outlined in the canvas color so it
  // reads over any line it crosses.
  const label = (end: RefEdgeEnd, text: string, color: string) => {
    const p = cardinalityLabelPosition(end);
    return (
      <text
        x={p.x}
        y={p.y}
        textAnchor="middle"
        fontSize={11}
        fontWeight={700}
        strokeWidth={3}
        paintOrder="stroke"
        style={{ fill: color, stroke: "hsl(var(--background))" }}
      >
        {text}
      </text>
    );
  };

  if (layer === "hit") {
    return (
      <svg
        className="absolute overflow-visible pointer-events-none"
        style={{ left: 0, top: 0, width, height }}
      >
        {routed.map(({ ref, geometry }) => (
          <path
            key={ref.id}
            d={geometry.path}
            fill="none"
            stroke="transparent"
            strokeWidth={10}
            style={{ pointerEvents: "stroke", cursor: "pointer" }}
            onPointerEnter={(e) => onRefHover(ref.id, e.clientX, e.clientY)}
            onPointerMove={(e) => onRefHover(ref.id, e.clientX, e.clientY)}
            onPointerLeave={() => onRefHover(null)}
          />
        ))}
      </svg>
    );
  }

  return (
    <svg
      className="absolute overflow-visible pointer-events-none"
      style={{ left: 0, top: 0, width, height }}
    >
      <style>{`@keyframes dbml-ref-flow { to { stroke-dashoffset: -16; } }`}</style>
      {ordered.map(({ ref, geometry, markers }) => {
        const highlighted = highlightedRefIds.has(ref.id);
        const stroke = highlighted ? HIGHLIGHT_STROKE : NORMAL_STROKE;
        return (
          <g key={ref.id} opacity={anyHighlight && !highlighted ? 0.35 : 1}>
            <path
              d={geometry.path}
              fill="none"
              strokeWidth={highlighted ? 2 : 1.25}
              strokeDasharray={highlighted ? "6 2" : undefined}
              style={{
                stroke,
                animation: highlighted ? "dbml-ref-flow 0.6s linear infinite" : undefined,
              }}
            />
            {marker(geometry.source, markers.source, stroke, highlighted ? 1.75 : 1.25)}
            {marker(geometry.target, markers.target, stroke, highlighted ? 1.75 : 1.25)}
            {ref.id === hoveredRefId && (
              <>
                {label(geometry.source, ref.source.relation, stroke)}
                {label(geometry.target, ref.target.relation, stroke)}
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export default EdgeLayer;
