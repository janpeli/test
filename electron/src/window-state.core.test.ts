import { describe, expect, it } from "vitest";
import { boundsToSave } from "./window-state.core";

const saved = { x: 200, y: 150, width: 1234, height: 811 };

describe("boundsToSave", () => {
  it("keeps the saved bounds when the difference is only rounding", () => {
    const current = { x: 198, y: 148, width: 1241, height: 819 };
    expect(boundsToSave(current, saved)).toEqual(saved);
  });

  it("uses the current bounds after a real resize or move", () => {
    const resized = { ...saved, width: 1400 };
    const moved = { ...saved, x: 500 };
    expect(boundsToSave(resized, saved)).toEqual(resized);
    expect(boundsToSave(moved, saved)).toEqual(moved);
  });

  it("does not save rounding in the size when the window was only moved", () => {
    const current = { x: 500, y: 150, width: 1241, height: 819 };
    expect(boundsToSave(current, saved)).toEqual({ ...saved, x: 500 });
  });

  it("uses the current bounds when nothing was saved", () => {
    expect(boundsToSave(saved, undefined)).toEqual(saved);
  });
});
