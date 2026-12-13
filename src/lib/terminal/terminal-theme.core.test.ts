import { describe, expect, it } from "vitest";
import { buildTerminalTheme, hslTripleToHex, luminance } from "./terminal-theme.core";

describe("hslTripleToHex", () => {
  it("converts shadcn HSL triples", () => {
    expect(hslTripleToHex("0 0% 100%")).toBe("#ffffff");
    expect(hslTripleToHex("0 0% 0%")).toBe("#000000");
    expect(hslTripleToHex("0 100% 50%")).toBe("#ff0000");
    expect(hslTripleToHex("120 100% 25%")).toBe("#008000");
    expect(hslTripleToHex(" 218 74% 53% ")).toBe("#2e6fe0");
  });
  it("accepts fractional values and a trailing alpha", () => {
    expect(hslTripleToHex("198 14.3% 2.08%")).toMatch(/^#[0-9a-f]{6}$/);
    expect(hslTripleToHex("0 0% 100% / 0.5")).toBe("#ffffff");
  });
  it("returns null for garbage", () => {
    expect(hslTripleToHex("")).toBeNull();
    expect(hslTripleToHex("red")).toBeNull();
  });
});

describe("buildTerminalTheme", () => {
  it("uses the light ANSI palette on a light background", () => {
    const t = buildTerminalTheme({ background: "0 0% 98%", foreground: "0 0% 27%", primary: "218 74% 53%" });
    expect(t.background).toBe("#fafafa");
    expect(t.blue).toBe("#0451a5");
    expect(t.selectionBackground).toBe("#2e6fe066");
    expect(t.cursor).toBe(t.foreground);
  });
  it("uses the dark ANSI palette on a dark background", () => {
    const t = buildTerminalTheme({ background: "0 0% 17%", foreground: "0 0% 89%", primary: "216 84% 62%" });
    expect(luminance(t.background)).toBeLessThan(0.4);
    expect(t.blue).toBe("#2472c8");
  });
  it("falls back when variables are missing", () => {
    const t = buildTerminalTheme({ background: "", foreground: "", primary: "" });
    expect(t.background).toBe("#1e1e1e");
  });
});
