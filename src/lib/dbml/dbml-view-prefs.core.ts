// App-wide DBML editor view preferences persisted in localStorage (not in the
// per-file layout sidecar). Pure: callers pass `window.localStorage`.

const SHOW_GRID_DOTS_KEY = "dbml-show-grid-dots";

/** Persisted "show dotted background grid" preference (default on). */
export function readShowGridDots(storage: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    return storage?.getItem(SHOW_GRID_DOTS_KEY) !== "false";
  } catch {
    return true;
  }
}

export function writeShowGridDots(
  storage: Pick<Storage, "setItem"> | undefined,
  value: boolean
): void {
  try {
    storage?.setItem(SHOW_GRID_DOTS_KEY, String(value));
  } catch {
    // ignore (private mode / quota)
  }
}
