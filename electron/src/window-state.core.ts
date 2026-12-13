export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  bounds: WindowBounds;
  isMaximized: boolean;
}

// Largest per-field difference (DIP) attributed to rounding rather than the
// user; observed drift is up to ~8px per launch.
const ROUNDING_TOLERANCE = 12;

/**
 * Picks the bounds to persist on close. With fractional display scaling
 * Electron reports bounds a few px larger than requested, so saving them
 * verbatim grows the window on every launch. Bounds within rounding distance
 * of the previously saved ones therefore keep the saved values. Each field is
 * judged on its own: moving the window must not save its inflated size.
 */
export function boundsToSave(
  current: WindowBounds,
  saved: WindowBounds | undefined
): WindowBounds {
  if (!saved) return current;
  const pick = (k: keyof WindowBounds) =>
    Math.abs(current[k] - saved[k]) <= ROUNDING_TOLERANCE ? saved[k] : current[k];
  return {
    x: pick("x"),
    y: pick("y"),
    width: pick("width"),
    height: pick("height"),
  };
}
