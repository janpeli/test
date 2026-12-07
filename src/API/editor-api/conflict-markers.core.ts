// Pure detection of git merge-conflict markers in file content. No app imports
// (CLAUDE.md "*.core.ts" convention) — tested in conflict-markers.core.test.ts.
//
// A conflict hunk as git writes it (merge.conflictStyle merge / diff3 / zdiff3):
//
//   <<<<<<< HEAD
//   ours
//   ||||||| base          (diff3 / zdiff3 only)
//   base
//   =======
//   theirs
//   >>>>>>> branch
//
// Only a complete hunk counts — an opening `<<<<<<<` line, then a `=======`
// separator line, then a closing `>>>>>>>` line, in that order, each starting
// at column 0. A lone `=======` (e.g. a Markdown setext heading underline) or a
// stray `<<<<<<<` inside a string does not match.

const OPEN = /^<{7}(?:[ \t].*)?$/;
const SEPARATOR = /^={7}[ \t]*$/;
const CLOSE = /^>{7}(?:[ \t].*)?$/;

/** True when `content` contains at least one complete git conflict hunk. */
export function hasConflictMarkers(content: string | null | undefined): boolean {
  if (typeof content !== "string" || content.indexOf("<<<<<<<") === -1) return false;
  let state: "outside" | "ours" | "theirs" = "outside";
  for (const rawLine of content.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (state === "outside") {
      if (OPEN.test(line)) state = "ours";
    } else if (state === "ours") {
      if (SEPARATOR.test(line)) state = "theirs";
      else if (OPEN.test(line)) state = "ours"; // restart on a nested/garbled opener
    } else if (CLOSE.test(line)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether an open file should be treated as conflicted (open on SOURCE,
 * "Conflicts" badge). Object (FORM) files: markers alone — YAML can't hold a
 * column-0 hunk legitimately. Any other file (Markdown, SQL, …) may document
 * a conflict example, so it also has to be one git lists as conflicted.
 */
export function isConflictedFile(
  content: string | null | undefined,
  modes: readonly string[] | undefined,
  id: string,
  gitConflicted: readonly string[] | undefined,
): boolean {
  if (!hasConflictMarkers(content)) return false;
  return (modes ?? []).includes("FORM") || (gitConflicted ?? []).includes(id);
}
