import { describe, expect, it } from "vitest";
import {
  NARROW_EDITOR_PX,
  displayedViews,
  focusView,
  switchToView,
  isNarrowWidth,
} from "./pane-layout.core";

describe("isNarrowWidth", () => {
  it("is narrow strictly below the threshold", () => {
    expect(isNarrowWidth(NARROW_EDITOR_PX - 1)).toBe(true);
    expect(isNarrowWidth(NARROW_EDITOR_PX)).toBe(false);
  });

  it("treats an unmeasured (0) width as not narrow", () => {
    expect(isNarrowWidth(0)).toBe(false);
  });
});

describe("displayedViews", () => {
  it("shows every active view when wide", () => {
    expect(displayedViews(["FORM", "HISTORY"], false)).toEqual(["FORM", "HISTORY"]);
  });

  it("shows only the most recently opened view when narrow", () => {
    expect(displayedViews(["FORM", "SOURCE", "HISTORY"], true)).toEqual(["HISTORY"]);
  });

  it("keeps a single view as is", () => {
    expect(displayedViews(["FORM"], true)).toEqual(["FORM"]);
    expect(displayedViews([], true)).toEqual([]);
  });
});

describe("focusView", () => {
  it("moves an open view to the end", () => {
    expect(focusView(["FORM", "SOURCE", "HISTORY"], "FORM")).toEqual([
      "SOURCE",
      "HISTORY",
      "FORM",
    ]);
  });

  it("adds a closed view at the end", () => {
    expect(focusView(["FORM"], "HISTORY")).toEqual(["FORM", "HISTORY"]);
  });

  it("returns the same array when the view is already last", () => {
    const views = ["FORM", "HISTORY"];
    expect(focusView(views, "HISTORY")).toBe(views);
  });
});

describe("switchToView", () => {
  it("brings an open view to the front", () => {
    expect(switchToView(["FORM", "HISTORY"], "FORM")).toEqual(["HISTORY", "FORM"]);
  });

  it("replaces the displayed view with a view that is not open", () => {
    expect(switchToView(["FORM", "PRODUCT"], "SOURCE")).toEqual(["FORM", "SOURCE"]);
  });

  it("keeps the split size constant across several switches", () => {
    let views: readonly string[] = ["FORM", "PRODUCT"];
    for (const v of ["SOURCE", "HISTORY", "PRODUCT"]) views = switchToView(views, v);
    expect(views).toEqual(["FORM", "PRODUCT"]);
  });

  it("returns the same array for the displayed view", () => {
    const views = ["FORM", "HISTORY"];
    expect(switchToView(views, "HISTORY")).toBe(views);
  });

  it("adds to an empty list", () => {
    expect(switchToView([], "FORM")).toEqual(["FORM"]);
  });
});
