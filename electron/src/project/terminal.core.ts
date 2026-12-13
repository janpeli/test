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
// how Node/Electron tools behave when started from the terminal.
const STRIP_EXACT = new Set(["NODE_OPTIONS", "NODE_ENV", "DIST", "PUBLIC", "VITE_DEV_SERVER_URL"]);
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
