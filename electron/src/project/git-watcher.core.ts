// Pure rules for deciding which `.git` fs events should trigger a refresh.

export const GIT_WATCH_DEBOUNCE_MS = 300;

/**
 * Whether a change to `filename` (relative to the watched dir) is relevant.
 * `null`/empty filenames (some platforms omit them) are treated as relevant.
 * Ignores `*.lock` files at any depth and anything under `objects/`
 * (also `logs/`, which only mirrors ref updates and is noisy).
 */
export function isRelevantGitEvent(filename: string | null | undefined): boolean {
  if (!filename) return true;
  const parts = filename.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return true;
  if (parts[parts.length - 1].endsWith(".lock")) return false;
  if (parts[0] === "objects" || parts[0] === "logs") return false;
  return true;
}

/**
 * Parses `git rev-parse --absolute-git-dir --git-common-dir` output (two
 * lines) into the dirs to watch. For a plain repo both are the same.
 */
export function parseGitDirs(
  output: string,
  resolve: (cwdRelative: string) => string
): { gitDir: string; commonDir: string } | null {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 1) return null;
  const gitDir = lines[0];
  const commonDir = lines[1] ? resolve(lines[1]) : gitDir;
  return { gitDir, commonDir };
}
