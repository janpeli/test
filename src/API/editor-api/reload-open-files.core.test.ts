import { describe, expect, it } from "vitest";
import {
  classifyReadError,
  decideReload,
  keepDirtyWarningKey,
  viewsForConflictedFile,
  type OpenFileSnapshot,
} from "./reload-open-files.core";

const clean: OpenFileSnapshot = { id: "a.yaml", content: "x: 1\n", mtimeMs: 100 };

describe("decideReload", () => {
  it("skips a file that was closed meanwhile", () => {
    expect(decideReload(undefined, { kind: "missing" })).toEqual({ action: "skip" });
  });

  it("skips new (never saved) files", () => {
    expect(
      decideReload({ ...clean, isNew: true, isDirty: true }, { kind: "missing" })
    ).toEqual({ action: "skip" });
  });

  it("reloads a clean file whose content changed", () => {
    expect(
      decideReload(clean, { kind: "ok", content: "x: 2\n", mtimeMs: 200 })
    ).toEqual({ action: "reload", content: "x: 2\n", mtimeMs: 200 });
  });

  it("only refreshes the baseline when content is identical", () => {
    expect(
      decideReload(clean, { kind: "ok", content: "x: 1\n", mtimeMs: 200 })
    ).toEqual({ action: "touch", mtimeMs: 200 });
  });

  it("skips an unchanged clean file", () => {
    expect(
      decideReload(clean, { kind: "ok", content: "x: 1\n", mtimeMs: 100 })
    ).toEqual({ action: "skip" });
  });

  it("closes a clean file that vanished", () => {
    expect(decideReload(clean, { kind: "missing" })).toEqual({ action: "close" });
  });

  it("keeps a dirty file whose disk copy changed", () => {
    expect(
      decideReload(
        { ...clean, isDirty: true, content: "x: edited\n" },
        { kind: "ok", content: "x: 2\n", mtimeMs: 200 }
      )
    ).toEqual({ action: "keep-dirty", reason: "changed" });
  });

  it("keeps a dirty file that vanished", () => {
    expect(decideReload({ ...clean, isDirty: true }, { kind: "missing" })).toEqual({
      action: "keep-dirty",
      reason: "missing",
    });
  });

  it("stays quiet for a dirty file whose disk copy did not move", () => {
    expect(
      decideReload(
        { ...clean, isDirty: true, content: "x: edited\n" },
        { kind: "ok", content: "x: 1\n", mtimeMs: 100 }
      )
    ).toEqual({ action: "skip" });
  });

  it("stays quiet for a dirty file without a known baseline", () => {
    expect(
      decideReload(
        { id: "a", content: "e", isDirty: true },
        { kind: "ok", content: "x", mtimeMs: 5 }
      )
    ).toEqual({ action: "skip" });
  });

  it("reports read errors without touching the file", () => {
    expect(decideReload(clean, { kind: "error", message: "EACCES" })).toEqual({
      action: "error",
      message: "EACCES",
    });
  });
});

describe("classifyReadError", () => {
  it("maps ENOENT to missing", () => {
    expect(
      classifyReadError(
        "Error invoking remote method 'get-file-contents': Error: ENOENT: no such file or directory, open '/p/a.yaml'"
      )
    ).toEqual({ kind: "missing" });
  });

  it("keeps other errors", () => {
    expect(classifyReadError("EACCES: permission denied")).toEqual({
      kind: "error",
      message: "EACCES: permission denied",
    });
  });
});

describe("viewsForConflictedFile", () => {
  const objectModes = ["SOURCE", "FORM", "PRODUCT"];

  it("hides DRAWIO, which would autosave a pre-conflict diagram", () => {
    expect(viewsForConflictedFile(["DRAWIO"], ["SOURCE", "DRAWIO"])).toEqual(["SOURCE"]);
    expect(viewsForConflictedFile(["DRAWIO", "SOURCE"], ["SOURCE", "DRAWIO"])).toEqual([
      "SOURCE",
    ]);
  });

  it("replaces FORM with SOURCE", () => {
    expect(viewsForConflictedFile(["FORM"], objectModes)).toEqual(["SOURCE"]);
  });

  it("keeps other views, SOURCE last (displayed when narrow)", () => {
    expect(viewsForConflictedFile(["FORM", "PRODUCT"], objectModes)).toEqual([
      "PRODUCT",
      "SOURCE",
    ]);
  });

  it("hides FORM when SOURCE is already shown", () => {
    expect(viewsForConflictedFile(["FORM", "SOURCE"], objectModes)).toEqual(["SOURCE"]);
  });

  it("is a no-op when SOURCE is last and FORM is not shown", () => {
    expect(viewsForConflictedFile(["PRODUCT", "SOURCE"], objectModes)).toBeNull();
    expect(viewsForConflictedFile(["MARKDOWN", "SOURCE"], ["SOURCE", "MARKDOWN"])).toBeNull();
  });

  it("moves SOURCE last when another view is more recent", () => {
    expect(viewsForConflictedFile(["SOURCE", "MARKDOWN"], ["SOURCE", "MARKDOWN"])).toEqual([
      "MARKDOWN",
      "SOURCE",
    ]);
  });

  it("adds SOURCE for non-form files too (e.g. markdown preview only)", () => {
    expect(viewsForConflictedFile(["MARKDOWN"], ["SOURCE", "MARKDOWN"])).toEqual([
      "MARKDOWN",
      "SOURCE",
    ]);
  });

  it("is a no-op without a SOURCE mode", () => {
    expect(viewsForConflictedFile(["FORM"], ["FORM"])).toBeNull();
  });
});

describe("keepDirtyWarningKey", () => {
  const dirty = { id: "a", content: "x", isDirty: true, mtimeMs: 1 };
  it("is stable for the same disk change and changes with a new one", () => {
    const d1 = { kind: "ok" as const, content: "y", mtimeMs: 2 };
    const d2 = { kind: "ok" as const, content: "z", mtimeMs: 3 };
    const k1 = keepDirtyWarningKey(decideReload(dirty, d1), d1);
    expect(k1).not.toBeNull();
    expect(keepDirtyWarningKey(decideReload(dirty, d1), d1)).toBe(k1);
    expect(keepDirtyWarningKey(decideReload(dirty, d2), d2)).not.toBe(k1);
  });
  it("is null for non-warning decisions", () => {
    const same = { kind: "ok" as const, content: "x", mtimeMs: 1 };
    expect(keepDirtyWarningKey(decideReload(dirty, same), same)).toBeNull();
  });
});
