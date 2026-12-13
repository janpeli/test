import { describe, expect, it } from "vitest";
import {
  buildTerminalEnv,
  clampDimension,
  isShellBusy,
  parseForegroundPgid,
  resolveShell,
} from "./terminal.core";

describe("resolveShell", () => {
  it("uses $SHELL as a login shell on Linux/macOS", () => {
    expect(resolveShell({ SHELL: "/usr/bin/fish" }, "linux")).toEqual({
      file: "/usr/bin/fish",
      args: ["-l"],
    });
  });
  it("falls back per platform when $SHELL is missing or blank", () => {
    expect(resolveShell({}, "linux").file).toBe("/bin/bash");
    expect(resolveShell({ SHELL: "  " }, "darwin").file).toBe("/bin/zsh");
  });
  it("uses PowerShell on Windows regardless of $SHELL", () => {
    expect(resolveShell({ SHELL: "/bin/bash" }, "win32").file).toBe("powershell.exe");
  });
});

describe("buildTerminalEnv", () => {
  it("strips Electron/Vite/Node process vars and keeps the rest", () => {
    const env = buildTerminalEnv({
      PATH: "/usr/bin",
      HOME: "/home/u",
      ELECTRON_RUN_AS_NODE: "1",
      ELECTRON_NO_ATTACH_CONSOLE: "1",
      NODE_OPTIONS: "--inspect",
      VITE_DEV_SERVER_URL: "http://localhost:5173/",
      DIST: "/app/dist",
      UNDEF: undefined,
    });
    expect(env.PATH).toBe("/usr/bin");
    expect(env.HOME).toBe("/home/u");
    for (const k of ["ELECTRON_RUN_AS_NODE", "ELECTRON_NO_ATTACH_CONSOLE", "NODE_OPTIONS", "VITE_DEV_SERVER_URL", "DIST", "UNDEF"]) {
      expect(env).not.toHaveProperty(k);
    }
  });
  it("keeps the user's generic variables such as Windows' PUBLIC", () => {
    const env = buildTerminalEnv({ PUBLIC: "C:\\Users\\Public", VITE_PUBLIC: "/app/public" });
    expect(env.PUBLIC).toBe("C:\\Users\\Public");
    expect(env).not.toHaveProperty("VITE_PUBLIC");
  });
  it("advertises a 256-colour/truecolor xterm", () => {
    const env = buildTerminalEnv({ TERM: "dumb" });
    expect(env.TERM).toBe("xterm-256color");
    expect(env.COLORTERM).toBe("truecolor");
  });
});

describe("clampDimension", () => {
  it("floors and clamps to 1..1000, falling back on garbage", () => {
    expect(clampDimension(80.7, 1)).toBe(80);
    expect(clampDimension(0, 24)).toBe(1);
    expect(clampDimension(5000, 24)).toBe(1000);
    expect(clampDimension(NaN, 24)).toBe(24);
    expect(clampDimension("80", 24)).toBe(24);
  });
});

describe("parseForegroundPgid", () => {
  it("reads tpgid (field 8) from /proc/<pid>/stat", () => {
    expect(parseForegroundPgid("4242 (bash) S 4200 4242 4242 34817 5010 4194560 1 2 3")).toBe(5010);
  });
  it("counts fields from the last `)` when comm contains spaces or parens", () => {
    expect(parseForegroundPgid("7 (a) b (c) S 1 7 7 34817 7 0")).toBe(7);
  });
  it("returns null without a controlling tty or for garbage", () => {
    expect(parseForegroundPgid("7 (bash) S 1 7 7 0 -1 0")).toBeNull();
    expect(parseForegroundPgid("")).toBeNull();
    expect(parseForegroundPgid("7 (bash) S")).toBeNull();
  });
});

describe("isShellBusy", () => {
  it("is idle while the shell's own process group has the terminal", () => {
    expect(isShellBusy(4242, 4242, "linux")).toBe(false);
    expect(isShellBusy(4242, 4242, "darwin")).toBe(false);
  });
  it("is busy when another process group has it, even the same interpreter", () => {
    // `bash deploy.sh` under bash: same name, different process group.
    expect(isShellBusy(5010, 4242, "linux")).toBe(true);
  });
  it("is busy when the foreground group is unknown", () => {
    expect(isShellBusy(null, 4242, "linux")).toBe(true);
  });
  it("treats every live Windows session as busy", () => {
    expect(isShellBusy(4242, 4242, "win32")).toBe(true);
  });
});
