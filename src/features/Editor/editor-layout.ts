import { createContext, useContext, useEffect, useState } from "react";
import type { RefObject } from "react";
import { useAppSelectorWithParams } from "@/hooks/hooks";
import { selectOpenFileActiveViews } from "@/API/editor-api/editor-api.selectors";
import type { EditorModeType } from "@/API/editor-api/editor-api.slice";
import { displayedViews, isNarrowWidth } from "@/lib/pane-layout.core";

/**
 * Layout facts of one ContentEditor, shared with its menubar and panes.
 * `narrow`: the editor area is too narrow for a split, so only the most
 * recently opened view is displayed (see `pane-layout.core.ts`).
 */
export const EditorLayoutContext = createContext<{ narrow: boolean }>({
  narrow: false,
});

/** Tracks whether the element is narrower than the split threshold. */
export function useNarrowWidth(ref: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setNarrow(isNarrowWidth(el.clientWidth));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return narrow;
}

/**
 * The views actually displayed for the editor's open file — all active views,
 * or only the most recent one when the editor is narrow. Use this (not
 * `activeViews`) for anything that depends on a pane being visible.
 */
export function useDisplayedViews(editorIdx: number): EditorModeType[] {
  const { narrow } = useContext(EditorLayoutContext);
  const activeViews =
    useAppSelectorWithParams(selectOpenFileActiveViews, { editorIdx }) ?? [];
  return displayedViews(activeViews, narrow);
}
