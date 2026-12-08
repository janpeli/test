import { describe, expect, it } from "vitest";
import { rewriteIdOnRename } from "./compare-paths.core";

describe("rewriteIdOnRename", () => {
  it("renames the file itself", () => {
    expect(rewriteIdOnRename("a.yaml", "a.yaml", "b.yaml")).toBe("b.yaml");
  });
  it("rewrites the prefix of descendants of a renamed folder", () => {
    expect(rewriteIdOnRename("m/a.yaml", "m", "n")).toBe("n/a.yaml");
  });
  it("leaves unrelated ids, including name-prefix siblings, alone", () => {
    expect(rewriteIdOnRename("m2/a.yaml", "m", "n")).toBe("m2/a.yaml");
    expect(rewriteIdOnRename("x.yaml", "a.yaml", "b.yaml")).toBe("x.yaml");
  });
});
