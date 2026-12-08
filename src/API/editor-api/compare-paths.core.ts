/**
 * Pure id (project-relative path) helpers that keep Compare references in step
 * with file/folder rename, move and delete. No app/store imports.
 */

/**
 * New id of `id` after `oldId` was renamed/moved to `newId`. `oldId` may be a
 * folder, in which case descendants get the new prefix. Unaffected ids are
 * returned unchanged.
 */
export function rewriteIdOnRename(
  id: string,
  oldId: string,
  newId: string
): string {
  if (id === oldId) return newId;
  if (id.startsWith(oldId + "/")) return newId + id.slice(oldId.length);
  return id;
}
