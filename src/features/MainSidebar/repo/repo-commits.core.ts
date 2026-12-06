/**
 * Pure helpers for the Repo panel's commit list (dependency-free so they are
 * unit-testable without the app/Electron).
 */

export const COMMIT_PAGE_SIZE = 20;

export type CommitLike = {
  hash: string;
  message: string;
  author_name: string;
};

/** Appends `extra` after `base`, dropping any commit whose hash is already present. */
export function mergeCommits<T extends { hash: string }>(
  base: T[],
  extra: T[]
): T[] {
  const seen = new Set(base.map((c) => c.hash));
  const out = [...base];
  for (const c of extra) {
    if (seen.has(c.hash)) continue;
    seen.add(c.hash);
    out.push(c);
  }
  return out;
}

/** Case-insensitive substring match on message, author and hash. */
export function filterCommits<T extends CommitLike>(
  commits: T[],
  query: string
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return commits;
  return commits.filter(
    (c) =>
      c.message.toLowerCase().includes(q) ||
      c.author_name.toLowerCase().includes(q) ||
      c.hash.toLowerCase().includes(q)
  );
}

export type StatusPresentation = { letter: string; label: string; className: string };

const STATUS: Record<string, StatusPresentation> = {
  A: { letter: "A", label: "Added", className: "text-green-600 dark:text-green-400" },
  M: { letter: "M", label: "Modified", className: "text-amber-600 dark:text-amber-400" },
  D: { letter: "D", label: "Deleted", className: "text-red-600 dark:text-red-400" },
  R: { letter: "R", label: "Renamed", className: "text-blue-600 dark:text-blue-400" },
  C: { letter: "C", label: "Copied", className: "text-blue-600 dark:text-blue-400" },
  T: { letter: "T", label: "Type changed", className: "text-purple-600 dark:text-purple-400" },
};

export function statusPresentation(status: string): StatusPresentation {
  return (
    STATUS[status] ?? {
      letter: status || "?",
      label: "Changed",
      className: "text-muted-foreground",
    }
  );
}

/** Folder part of a project-relative path ("" for top level). */
export function parentFolder(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(0, i) : "";
}
