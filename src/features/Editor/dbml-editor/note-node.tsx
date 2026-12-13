import { useMemo } from "react";
import { StickyNote } from "lucide-react";
import type { DbmlStickyNote } from "@/lib/dbml/dbml-parser.core";
import type { DbmlNoteLayout } from "@/lib/dbml/dbml-layout-file.core";
import {
  NOTE_COLORS,
  NOTE_HEADER_HEIGHT,
  NOTE_MIN_HEIGHT,
  NOTE_MIN_WIDTH,
} from "@/lib/dbml/dbml-layout.core";
import { useDragDelta } from "./use-drag-delta";
import { renderNoteMarkdown } from "./note-markdown";

type NoteNodeProps = {
  note: DbmlStickyNote;
  // The committed box (drag deltas are measured from it)…
  box: DbmlNoteLayout;
  // …and, while this note is being moved/resized, the box to draw instead.
  liveBox: DbmlNoteLayout | null;
  viewRef: React.MutableRefObject<{ scale: number; x: number; y: number }>;
  // Live preview of a move/resize while the pointer is down…
  onLiveChange: (name: string, box: DbmlNoteLayout) => void;
  // …and the final box on release, to persist.
  onCommit: (name: string, box: DbmlNoteLayout) => void;
};

const moved = (box: DbmlNoteLayout, dx: number, dy: number): DbmlNoteLayout => ({
  ...box,
  x: Math.round(box.x + dx),
  y: Math.round(box.y + dy),
});

const resized = (box: DbmlNoteLayout, dx: number, dy: number): DbmlNoteLayout => ({
  ...box,
  width: Math.max(NOTE_MIN_WIDTH, Math.round(box.width + dx)),
  height: Math.max(NOTE_MIN_HEIGHT, Math.round(box.height + dy)),
});

const preventLinkActivation = (e: React.MouseEvent) => {
  if ((e.target as HTMLElement).closest("a")) e.preventDefault();
};

/**
 * A standalone DBML `Note` drawn as a sticky note: drag anywhere to move,
 * drag the bottom-right corner to resize. Content is edited in SOURCE; the
 * box itself is saved in the sidecar layout file.
 */
function NoteNode({ note, box, liveBox, viewRef, onLiveChange, onCommit }: NoteNodeProps) {
  const shown = liveBox ?? box;
  const html = useMemo(() => renderNoteMarkdown(note.content), [note.content]);

  // Deltas are relative to the pointer-down origin, so both handlers compute
  // from the committed `box`, never the live one (that would compound).
  const move = useDragDelta(
    viewRef,
    (dx, dy) => onLiveChange(note.name, moved(box, dx, dy)),
    (dx, dy) => onCommit(note.name, moved(box, dx, dy))
  );
  const resize = useDragDelta(
    viewRef,
    (dx, dy) => onLiveChange(note.name, resized(box, dx, dy)),
    (dx, dy) => onCommit(note.name, resized(box, dx, dy))
  );

  return (
    <div
      className="absolute flex flex-col overflow-hidden rounded-md shadow-md cursor-grab active:cursor-grabbing"
      style={{
        left: shown.x,
        top: shown.y,
        width: shown.width,
        height: shown.height,
        backgroundColor: NOTE_COLORS.body,
        border: `1px solid ${NOTE_COLORS.border}`,
        color: NOTE_COLORS.text,
      }}
      title={note.name}
      {...move}
    >
      <div
        className="flex shrink-0 items-center gap-1.5 px-2 text-[11px] font-semibold"
        style={{ height: NOTE_HEADER_HEIGHT, backgroundColor: NOTE_COLORS.header }}
      >
        <StickyNote className="h-3 w-3 shrink-0" />
        <span className="truncate">{note.name}</span>
      </div>
      <div
        className="dbml-note-md min-h-0 flex-1 overflow-hidden px-2 py-1.5"
        // Links stay inert for every button and modifier (middle-click,
        // Ctrl/Shift-click would otherwise open a window): the canvas is for
        // arranging, and a click here is the end of a drag far more often
        // than a request to navigate. main.ts also refuses new windows.
        onClick={preventLinkActivation}
        onAuxClick={preventLinkActivation}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      <div
        className="absolute bottom-0 right-0 h-3 w-3 cursor-nwse-resize"
        style={{
          background: `linear-gradient(135deg, transparent 50%, ${NOTE_COLORS.border} 50%)`,
        }}
        title="Drag to resize"
        {...resize}
      />
    </div>
  );
}

export default NoteNode;
