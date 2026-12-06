/**
 * Pure git-decoration precompute for the project tree (dependency-free so it is
 * unit-testable without the app/Electron). Turns a GitInfo-like status snapshot
 * into an id -> status Map plus the Set of folder ids that contain changes, so
 * rendering a row is two O(1) lookups.
 */

export type GitFileStatus = "conflicted" | "modified" | "staged" | "untracked";

export type GitStatusLike = {
  staged: string[];
  modified: string[];
  not_added: string[];
  conflicted: string[];
};

export type GitDecorations = {
  status: Map<string, GitFileStatus>;
  dirtyFolders: Set<string>;
};

// Lowest to highest precedence; later entries overwrite earlier ones.
// conflicted > staged/modified (modified wins a tie: working-tree edits are the
// more actionable signal) > untracked. Deleted files are not in the tree.
const ORDER: [keyof GitStatusLike, GitFileStatus][] = [
  ["not_added", "untracked"],
  ["staged", "staged"],
  ["modified", "modified"],
  ["conflicted", "conflicted"],
];

export function buildGitDecorations(
  info: GitStatusLike | null | undefined
): GitDecorations {
  const status = new Map<string, GitFileStatus>();
  const dirtyFolders = new Set<string>();
  if (!info) return { status, dirtyFolders };
  for (const [key, value] of ORDER) {
    for (const id of info[key] ?? []) status.set(id, value);
  }
  for (const id of status.keys()) {
    let slash = id.lastIndexOf("/");
    while (slash > 0) {
      const dir = id.slice(0, slash);
      if (dirtyFolders.has(dir)) break; // ancestors already added
      dirtyFolders.add(dir);
      slash = dir.lastIndexOf("/");
    }
  }
  return { status, dirtyFolders };
}

export function gitDecorationsEqual(
  a: GitDecorations | null,
  b: GitDecorations | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.status.size !== b.status.size) return false;
  if (a.dirtyFolders.size !== b.dirtyFolders.size) return false;
  for (const [id, s] of a.status) if (b.status.get(id) !== s) return false;
  return true; // equal statuses imply equal dirty folders
}

export const GIT_STATUS_LABEL: Record<GitFileStatus, string> = {
  conflicted: "Conflicted",
  modified: "Modified",
  staged: "Staged",
  untracked: "Untracked",
};

/** Tailwind text colours with light/dark variants. */
export const GIT_STATUS_TEXT_CLASS: Record<GitFileStatus, string> = {
  conflicted: "text-red-600 dark:text-red-400",
  modified: "text-amber-600 dark:text-amber-400",
  staged: "text-green-600 dark:text-green-400",
  untracked: "text-emerald-700 dark:text-emerald-300",
};
