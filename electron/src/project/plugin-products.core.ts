/**
 * Drops products whose `name` repeats an earlier product of the same object
 * type. Product identity in the renderer is its name (selection, React keys,
 * `activeProductName`), so a duplicate could never be selected. The first
 * occurrence wins, matching how `selectOpenFileActiveProduct` resolves names.
 *
 * Pure (no fs/electron imports) so it can be unit-tested in isolation.
 */
export function dedupeProductsByName<T extends { name: string }>(
  products: T[],
): { products: T[]; duplicates: string[] } {
  const seen = new Set<string>();
  const kept: T[] = [];
  const duplicates: string[] = [];
  for (const product of products) {
    if (seen.has(product.name)) {
      duplicates.push(product.name);
      continue;
    }
    seen.add(product.name);
    kept.push(product);
  }
  return { products: kept, duplicates };
}
