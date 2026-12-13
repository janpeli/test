// Pure helpers for the integrated terminal (no electron / node-pty imports),
// so shell selection and env sanitising are unit-testable.

export interface ShellSpec {
  file: string;
  args: string[];
}

/**
 * The user's shell. On Linux/macOS it runs as a login shell (`-l`): an app
 * launched from the desktop menu/dock inherits a minimal PATH, and the login
 * profile is what adds ~/.local/bin, nvm, Homebrew etc. (so `claude`, `node`,
 * `git` resolve the same as in the user's normal terminal).
 */
export function resolveShell(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform
): ShellSpec {
  if (platform === "win32") {
    return { file: "powershell.exe", args: ["-NoLogo"] };
  }
  const fallback = platform === "darwin" ? "/bin/zsh" : "/bin/bash";
  const file = env.SHELL && env.SHELL.trim() ? env.SHELL : fallback;
  return { file, args: ["-l"] };
}

// Variables that make sense only for this Electron process and would change
// how Node/Electron tools behave when started from the terminal. Only what the
// app or its dev tooling sets: DIST (electron/main.ts), VITE_* (main.ts and
// the Vite dev server), ELECTRON_*, NODE_OPTIONS/NODE_ENV (set by `vite` in
// dev, inherited by Electron). Never generic names such as Windows' PUBLIC.
const STRIP_EXACT = new Set(["NODE_OPTIONS", "NODE_ENV", "DIST"]);
const STRIP_PREFIXES = ["ELECTRON_", "VITE_", "CHROME_DESKTOP"];

export function buildTerminalEnv(
  env: Record<string, string | undefined>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (STRIP_EXACT.has(key)) continue;
    if (STRIP_PREFIXES.some((p) => key.startsWith(p))) continue;
    out[key] = value;
  }
  out.TERM = "xterm-256color";
  out.COLORTERM = "truecolor";
  out.TERM_PROGRAM = "Dudok";
  return out;
}

/** Clamp a renderer-supplied dimension to something node-pty accepts. */
export function clampDimension(n: unknown, fallback: number): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.min(1000, Math.max(1, Math.floor(n)));
}

/**
 * The terminal's foreground process group (`tpgid`, field 8) from the
 * contents of /proc/<pid>/stat, or null if unparseable / no controlling tty.
 * `comm` (field 2) is in parentheses and may itself contain spaces or `)`,
 * so fields are counted from the last `)`.
 */
export function parseForegroundPgid(stat: string): number | null {
  const end = stat.lastIndexOf(")");
  if (end < 0) return null;
  // state ppid pgrp session tty_nr tpgid ...
  const fields = stat.slice(end + 1).trim().split(/\s+/);
  const tpgid = Number(fields[5]);
  return Number.isInteger(tpgid) && tpgid > 0 ? tpgid : null;
}

/**
 * Whether a terminal is running something other than its idle shell. An
 * interactive Unix shell puts each job in its own process group and hands it
 * the terminal, so the shell is idle exactly when the terminal's foreground
 * process group is the shell's own (its pid: it leads its session). Comparing
 * names instead would miss `bash script.sh` under bash. On Windows there is
 * no such signal, so a live session there counts as busy. An unknown
 * foreground group (lookup failed) counts as busy: a needless prompt beats
 * killing a running job.
 */
export function isShellBusy(
  foregroundPgid: number | null,
  shellPid: number,
  platform: NodeJS.Platform
): boolean {
  if (platform === "win32") return true;
  return foregroundPgid !== shellPid;
}
