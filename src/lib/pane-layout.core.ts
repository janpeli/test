// Pure pane-layout rules for the editor split (no app imports, unit-tested).
//
// `activeViews` (per EditedFile) is the set of panes the user has opened, in
// the order they were opened — the last entry is the most recently opened one.
// When the editor area is too narrow for a useful split, only that most recent
// pane is displayed. The stored `activeViews` is left untouched, so widening the
// window restores the full split.

/** Below this editor-area width (px) only one pane is displayed at a time. */
export const NARROW_EDITOR_PX = 900;

export const isNarrowWidth = (widthPx: number): boolean =>
  widthPx > 0 && widthPx < NARROW_EDITOR_PX;

/** The panes actually displayed for `activeViews` in the given layout. */
export function displayedViews<T>(activeViews: readonly T[], narrow: boolean): T[] {
  if (!narrow || activeViews.length <= 1) return [...activeViews];
  return [activeViews[activeViews.length - 1]];
}

/**
 * `activeViews` with `view` made the most recently opened one (moved to, or
 * added at, the end). Returns the same array when nothing changes.
 */
export function focusView<T>(activeViews: readonly T[], view: T): readonly T[] {
  if (activeViews[activeViews.length - 1] === view) return activeViews;
  return [...activeViews.filter((v) => v !== view), view];
}

/**
 * Narrow-mode view switch: an already-open view is brought to the front
 * (`focusView`); a view that is not open *replaces* the displayed (last) one,
 * so switching views while narrow doesn't grow the split that comes back when
 * the editor is widened again. Returns the same array when nothing changes.
 */
export function switchToView<T>(activeViews: readonly T[], view: T): readonly T[] {
  if (activeViews.includes(view) || activeViews.length === 0) {
    return focusView(activeViews, view);
  }
  return [...activeViews.slice(0, -1), view];
}
