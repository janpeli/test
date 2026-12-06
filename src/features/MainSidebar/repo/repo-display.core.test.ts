import { describe, it, expect } from "vitest";
import { buildDisplayNameMap } from "./repo-display.core";

describe("buildDisplayNameMap", () => {
  it("maps only leaves whose name differs from the file name", () => {
    const m = buildDisplayNameMap({
      id: "",
      name: "p",
      isLeaf: false,
      children: [
        { id: "m/customer.tbl.yaml", name: "customer", isLeaf: true },
        { id: "m/README.md", name: "README.md", isLeaf: true },
        { id: "m", name: "m", isLeaf: false, children: [] },
      ],
    });
    expect([...m]).toEqual([["m/customer.tbl.yaml", "customer"]]);
  });
  it("handles null", () => {
    expect(buildDisplayNameMap(null).size).toBe(0);
  });
});
