/**
 * Short, human-readable "time ago" for an ISO date string ("just now", "5m ago",
 * "3h ago", "2d ago", "4mo ago", "1y ago"). An unparseable input is returned
 * unchanged; a date in the future (clock skew) reads as "just now".
 *
 * `now` (ms since epoch) is injectable so the function stays pure/testable.
 * Used by the file History view and the Repo panel.
 */
export function relativeDate(iso: string, now: number = Date.now()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const sec = Math.round((now - then) / 1000);
  if (sec < 60) return "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 30) return `${day}d ago`;
  const mon = Math.round(day / 30);
  if (mon < 12) return `${mon}mo ago`;
  return `${Math.round(mon / 12)}y ago`;
}

/** Absolute local date-time for tooltips, or the input when unparseable. */
export function absoluteDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}
