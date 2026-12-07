// Client-side branch-name validation for the "Create branch…" dialog. Mirrors
// the rules of `git check-ref-format --branch` closely enough for instant
// feedback; the main process re-validates with git itself (authoritative).
// Pure, no app imports — tested in branch-name.core.test.ts.

/**
 * Returns an error message for an invalid / already-existing branch name, or
 * null when it is acceptable. `name` is validated as typed (not trimmed):
 * whitespace is never allowed in a ref name.
 */
export function validateBranchName(
  name: string,
  existing: readonly string[] = []
): string | null {
  if (name.length === 0) return "Enter a branch name.";
  if (/\s/.test(name)) return "Branch names cannot contain spaces.";
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f~^:?*[\\]/.test(name))
    return "Branch names cannot contain ~ ^ : ? * [ \\ or control characters.";
  if (name.startsWith("-")) return "Branch names cannot start with '-'.";
  if (name === "@") return "'@' is not a valid branch name.";
  if (name === "HEAD") return "'HEAD' is not a valid branch name.";
  if (name.includes("..")) return "Branch names cannot contain '..'.";
  if (name.includes("@{")) return "Branch names cannot contain '@{'.";
  if (name.startsWith("/") || name.endsWith("/") || name.includes("//"))
    return "Branch names cannot start or end with '/' or contain '//'.";
  if (name.endsWith(".")) return "Branch names cannot end with '.'.";
  for (const part of name.split("/")) {
    if (part.startsWith(".")) return "No part of a branch name may start with '.'.";
    if (part.endsWith(".lock")) return "No part of a branch name may end with '.lock'.";
  }
  if (existing.includes(name)) return `A branch named '${name}' already exists.`;
  return null;
}
