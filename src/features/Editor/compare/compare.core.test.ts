import { describe, expect, it } from "vitest";
import {
  baseName,
  canCompareWithSelected,
  compareTargetLabel,
  differenceSummary,
  readIgnoreWhitespace,
  sameTarget,
  withoutView,
  writeIgnoreWhitespace,
} from "./compare.core";

describe("baseName", () => {
  it("returns the last path segment", () => {
    expect(baseName("a/b/c.yaml")).toBe("c.yaml");
    expect(baseName("a\\b\\c.yaml")).toBe("c.yaml");
    expect(baseName("c.yaml")).toBe("c.yaml");
  });
});

describe("compareTargetLabel", () => {
  it("labels each kind", () => {
    expect(compareTargetLabel(undefined)).toBe("");
    expect(compareTargetLabel({ kind: "file", fileId: "m/x.yaml" })).toBe("x.yaml");
    expect(compareTargetLabel({ kind: "saved" })).toBe("Saved version");
    expect(compareTargetLabel({ kind: "text", text: "t", label: "Clipboard" })).toBe(
      "Clipboard"
    );
  });
});

describe("sameTarget", () => {
  it("compares by kind and payload", () => {
    expect(sameTarget(undefined, undefined)).toBe(true);
    expect(sameTarget({ kind: "saved" }, undefined)).toBe(false);
    expect(sameTarget({ kind: "saved" }, { kind: "saved" })).toBe(true);
    expect(
      sameTarget({ kind: "file", fileId: "a" }, { kind: "file", fileId: "a" })
    ).toBe(true);
    expect(
      sameTarget({ kind: "file", fileId: "a" }, { kind: "file", fileId: "b" })
    ).toBe(false);
    expect(
      sameTarget({ kind: "text", text: "x", label: "C" }, { kind: "text", text: "y", label: "C" })
    ).toBe(false);
    expect(sameTarget({ kind: "saved" }, { kind: "file", fileId: "a" })).toBe(false);
  });
});

describe("canCompareWithSelected", () => {
  it("needs another file selected", () => {
    expect(canCompareWithSelected(undefined, "a")).toBe(false);
    expect(canCompareWithSelected("a", "a")).toBe(false);
    expect(canCompareWithSelected("b", "a")).toBe(true);
  });
});

describe("differenceSummary", () => {
  it("pluralises", () => {
    expect(differenceSummary(undefined)).toBe("");
    expect(differenceSummary(0)).toBe("No differences");
    expect(differenceSummary(1)).toBe("1 difference");
    expect(differenceSummary(4)).toBe("4 differences");
  });
});

describe("withoutView", () => {
  it("removes the view, falling back when empty", () => {
    expect(withoutView(["SOURCE", "COMPARE"], "COMPARE", "SOURCE")).toEqual(["SOURCE"]);
    expect(withoutView(["COMPARE"], "COMPARE", "SOURCE")).toEqual(["SOURCE"]);
    expect(withoutView(["FORM"], "COMPARE", "SOURCE")).toEqual(["FORM"]);
  });
});

describe("ignore-whitespace preference", () => {
  it("round-trips and defaults to false", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    };
    expect(readIgnoreWhitespace(storage)).toBe(false);
    writeIgnoreWhitespace(storage, true);
    expect(readIgnoreWhitespace(storage)).toBe(true);
    expect(readIgnoreWhitespace(undefined)).toBe(false);
    expect(
      readIgnoreWhitespace({
        getItem: () => {
          throw new Error("denied");
        },
      })
    ).toBe(false);
  });
});
