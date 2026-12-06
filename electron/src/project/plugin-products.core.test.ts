import { describe, expect, it } from "vitest";
import { dedupeProductsByName } from "./plugin-products.core";

describe("dedupeProductsByName", () => {
  it("keeps products with unique names unchanged", () => {
    const products = [
      { name: "DDL", definition: "a" },
      { name: "Docs", definition: "b" },
    ];
    expect(dedupeProductsByName(products)).toEqual({
      products,
      duplicates: [],
    });
  });

  it("keeps the first product of a duplicated name and reports the rest", () => {
    const result = dedupeProductsByName([
      { name: "DDL", definition: "first" },
      { name: "Docs", definition: "b" },
      { name: "DDL", definition: "second" },
      { name: "DDL", definition: "third" },
    ]);
    expect(result.products).toEqual([
      { name: "DDL", definition: "first" },
      { name: "Docs", definition: "b" },
    ]);
    expect(result.duplicates).toEqual(["DDL", "DDL"]);
  });

  it("handles an empty list", () => {
    expect(dedupeProductsByName([])).toEqual({ products: [], duplicates: [] });
  });
});
