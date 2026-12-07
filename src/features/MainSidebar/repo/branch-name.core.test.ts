import { describe, expect, it } from "vitest";
import { validateBranchName } from "./branch-name.core";

describe("validateBranchName", () => {
  it.each(["main", "feature/x", "fix-123", "user/jan/topic", "v1.2", "a@b"])(
    "accepts %s",
    (name) => {
      expect(validateBranchName(name)).toBeNull();
    }
  );

  it.each([
    "",
    "has space",
    "tab\tname",
    "a~b",
    "a^b",
    "a:b",
    "a?b",
    "a*b",
    "a[b",
    "a\\b",
    "-x",
    "@",
    "HEAD",
    "a..b",
    "a@{b",
    "/a",
    "a/",
    "a//b",
    "a.",
    ".a",
    "x/.a",
    "a.lock",
    "x/a.lock/y",
  ])("rejects %j", (name) => {
    expect(validateBranchName(name)).not.toBeNull();
  });

  it("rejects an existing branch", () => {
    expect(validateBranchName("main", ["main", "dev"])).toMatch(/already exists/);
    expect(validateBranchName("feature", ["main", "dev"])).toBeNull();
  });
});
