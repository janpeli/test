import { describe, expect, it } from "vitest";
import {
  forgetLastProject,
  getLastProject,
  isProjectGone,
  rememberLastProject,
} from "./last-project.core";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

describe("last project", () => {
  it("remembers the most recent folder until forgotten", () => {
    const storage = memoryStorage();
    expect(getLastProject(storage)).toBeNull();
    rememberLastProject(storage, "/a");
    rememberLastProject(storage, "/b");
    expect(getLastProject(storage)).toBe("/b");
    forgetLastProject(storage);
    expect(getLastProject(storage)).toBeNull();
  });

  it("tolerates unavailable storage", () => {
    const fail = () => {
      throw new Error("unavailable");
    };
    const storage = { getItem: fail, setItem: fail, removeItem: fail };
    expect(getLastProject(storage)).toBeNull();
    expect(() => rememberLastProject(storage, "/a")).not.toThrow();
    expect(() => forgetLastProject(storage)).not.toThrow();
  });
});

describe("isProjectGone", () => {
  it.each([
    ["Error invoking remote method 'get-project-contents': Error: ENOENT: no such file or directory, scandir '/x'", true],
    ["ENOTDIR: not a directory", true],
    ["EACCES: permission denied", false],
    ["EIO: i/o error", false],
  ])("%s → %s", (message, gone) => {
    expect(isProjectGone(message)).toBe(gone);
  });
});
