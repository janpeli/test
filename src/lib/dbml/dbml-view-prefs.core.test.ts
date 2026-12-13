import { describe, expect, it } from "vitest";
import { readShowGridDots, writeShowGridDots } from "./dbml-view-prefs.core";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe("show grid dots preference", () => {
  it("defaults to on when nothing is stored or storage is missing", () => {
    expect(readShowGridDots(memoryStorage())).toBe(true);
    expect(readShowGridDots(undefined)).toBe(true);
  });

  it("round-trips the stored value", () => {
    const storage = memoryStorage();
    writeShowGridDots(storage, false);
    expect(readShowGridDots(storage)).toBe(false);
    writeShowGridDots(storage, true);
    expect(readShowGridDots(storage)).toBe(true);
  });

  it("swallows storage errors", () => {
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(readShowGridDots(throwing)).toBe(true);
    expect(() => writeShowGridDots(throwing, false)).not.toThrow();
  });
});
