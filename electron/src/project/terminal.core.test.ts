import { describe, expect, it } from "vitest";
import { buildTerminalEnv, clampDimension, resolveShell } from "./terminal.core";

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
