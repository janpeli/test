/**
 * Pure helper for the Repo panel's changes list: the model object's display
 * name (the project-structure node `name`, i.e. the file name without its
 * object-type suffix) for files where it differs from the file name.
 */

type StructureLike = {
  id: string;
  name: string;
  isLeaf: boolean;
  children?: StructureLike[];
};

/** id -> display name, only for leaves whose name differs from their file name. */
export function buildDisplayNameMap(
  structure: StructureLike | null | undefined
): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (node: StructureLike) => {
    if (node.isLeaf) {
      const file = node.id.slice(node.id.lastIndexOf("/") + 1);
      if (node.name && node.name !== file) map.set(node.id, node.name);
    }
    node.children?.forEach(walk);
  };
  if (structure) walk(structure);
  return map;
}
