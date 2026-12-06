import { useEffect, useMemo, useRef, type RefObject } from "react";
import * as monaco from "monaco-editor";
import { useFileBlame } from "@/API/blame-api/use-file-blame";
import type { GitBlameLine } from "electron/src/project";
import {
  ageBucket,
  blameHunks,
  escapeMarkdown,
  isUncommitted,
  shortHash,
  type BlameHunk,
} from "@/lib/blame/blame.core";
import { absoluteDate, relativeDate } from "@/lib/relative-date.core";
import "./blame.css";

const NBSP = " ";

function buildDecorations(
  hunks: BlameHunk<GitBlameLine>[],
  model: monaco.editor.ITextModel
): monaco.editor.IModelDeltaDecoration[] {
  const now = Date.now();
  const lineCount = model.getLineCount();
  const decos: monaco.editor.IModelDeltaDecoration[] = [];
  for (const h of hunks) {
    if (h.startLine > lineCount) break;
    const end = Math.min(h.endLine, lineCount);
    const e = h.entry;
    const age = ageBucket(e, now);
    const uncommitted = isUncommitted(e.hash);
    const label = uncommitted
      ? "Not committed"
      : `${e.author} · ${relativeDate(e.date, now)}`;
    const hover: monaco.IMarkdownString = {
      value: uncommitted
        ? "**Not committed** — changed in the working tree since the last commit"
        : `**${escapeMarkdown(e.author)}** · ${escapeMarkdown(
            absoluteDate(e.date)
          )} (${escapeMarkdown(relativeDate(e.date, now))})\n\n` +
          `\`${shortHash(e.hash)}\` ${escapeMarkdown(e.summary)}`,
    };
    const tooltip = uncommitted
      ? "Not committed"
      : `${e.author} · ${relativeDate(e.date, now)} · ${shortHash(e.hash)} ${e.summary}`;

    // Gutter bar + line-number hover over the whole hunk.
    decos.push({
      range: new monaco.Range(h.startLine, 1, end, 1),
      options: {
        isWholeLine: true,
        linesDecorationsClassName: `blame-bar blame-age-${age}`,
        linesDecorationsTooltip: tooltip,
        lineNumberHoverMessage: hover,
        stickiness:
          monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      },
    });
    // Compact inline "author · when" at the end of the hunk's first line.
    const col = model.getLineMaxColumn(h.startLine);
    decos.push({
      range: new monaco.Range(h.startLine, col, h.startLine, col),
      options: {
        linesDecorationsClassName: "blame-hunk-start",
        after: {
          content: `${NBSP.repeat(4)}${label}`,
          inlineClassName: `blame-annotation blame-age-${age}`,
        },
        showIfCollapsed: true,
        stickiness:
          monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      },
    });
  }
  return decos;
}

/**
 * Blame annotations for the SOURCE pane: one decoration set on the current
 * model (gutter age bar + line-number hover per hunk, inline "author · when"
 * on each hunk's first line). Rebuilt only when the blame data, the shown
 * file or the toggle changes — not per keystroke.
 *
 * Dirty buffer: blame describes the file on disk. While the buffer differs
 * (see `useFileBlame().stale`) the annotations are dimmed via a `blame-stale`
 * class on the editor root; Monaco keeps tracking ordinary edits so they stay
 * roughly aligned. A whole-content replacement (FORM→SOURCE sync, external
 * reload) would collapse every tracked decoration onto line 1, so that case
 * re-applies them at their blamed line numbers instead. The next save
 * refetches and clears the stale state.
 */
export function useMonacoBlame(
  editorRef: RefObject<monaco.editor.IStandaloneCodeEditor | null>,
  fileId: string | undefined,
  content: string | undefined
) {
  const { enabled, lines, stale } = useFileBlame(fileId, content);
  const hunks = useMemo(() => (lines ? blameHunks(lines) : []), [lines]);
  // The model the current decoration ids live on (models are per file and
  // outlive tab switches, so ids must be removed from their own model).
  const appliedRef = useRef<{
    model: monaco.editor.ITextModel;
    ids: string[];
  } | null>(null);

  useEffect(() => {
    const editor = editorRef.current;
    const model = editor?.getModel() ?? null;

    const clear = () => {
      const applied = appliedRef.current;
      if (applied && !applied.model.isDisposed()) {
        applied.model.deltaDecorations(applied.ids, []);
      }
      appliedRef.current = null;
    };
    const apply = () => {
      clear();
      if (!model || model.isDisposed() || !enabled || hunks.length === 0) return;
      const ids = model.deltaDecorations([], buildDecorations(hunks, model));
      appliedRef.current = { model, ids };
    };

    apply();
    if (!model || !enabled) return clear;

    let prevLength = model.getValueLength();
    const sub = model.onDidChangeContent((e) => {
      const full =
        e.isFlush ||
        e.changes.some((c) => c.rangeOffset === 0 && c.rangeLength >= prevLength);
      prevLength = model.getValueLength();
      if (full) apply();
    });
    return () => {
      sub.dispose();
      clear();
    };
    // fileId: the model switches with it (MonacoEditor's file-switch effect,
    // declared earlier, has already called setModel when this runs).
  }, [editorRef, fileId, enabled, hunks]);

  useEffect(() => {
    editorRef.current
      ?.getDomNode()
      ?.classList.toggle("blame-stale", enabled && stale);
  }, [editorRef, enabled, stale]);
}
