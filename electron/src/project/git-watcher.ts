import fs from "node:fs";
import path from "node:path";
import type { WebContents } from "electron";
import { openGit } from "./git";
import {
  GIT_WATCH_DEBOUNCE_MS,
  isRelevantGitEvent,
  parseGitDirs,
} from "./git-watcher.core";

// Push-event channel name lives in ipc-contract (EVENT_CHANNELS).
import { EVENT_CHANNELS } from "./ipc-contract";

interface Watcher {
  watchers: fs.FSWatcher[];
  timer: NodeJS.Timeout | null;
  /** Bumped on every (re)watch/unwatch so a stale async setup can bail out. */
  generation: number;
}

// One watcher per webContents (keyed by id).
const active = new Map<number, Watcher>();
const generations = new Map<number, number>();

function closeWatcher(id: number) {
  const w = active.get(id);
  if (!w) return;
  if (w.timer) clearTimeout(w.timer);
  for (const fsw of w.watchers) {
    try {
      fsw.close();
    } catch {
      /* already closed */
    }
  }
  active.delete(id);
}

async function resolveGitDirs(folderPath: string) {
  const out = await openGit(folderPath).raw([
    "rev-parse",
    "--absolute-git-dir",
    "--git-common-dir",
  ]);
  return parseGitDirs(out, (p) => path.resolve(folderPath, p));
}

export async function watchGitRepo(
  sender: WebContents,
  folderPath: string
): Promise<void> {
  const id = sender.id;
  const generation = (generations.get(id) ?? 0) + 1;
  generations.set(id, generation);
  closeWatcher(id);

  let dirs: ReturnType<typeof parseGitDirs>;
  try {
    dirs = await resolveGitDirs(folderPath);
  } catch {
    return; // not a repo (or git unavailable): nothing to watch
  }
  // Superseded by a newer watch/unwatch, or the window went away.
  if (!dirs || generations.get(id) !== generation || sender.isDestroyed()) return;

  const w: Watcher = { watchers: [], timer: null, generation };
  active.set(id, w);

  const fire = () => {
    if (w.timer) clearTimeout(w.timer);
    w.timer = setTimeout(() => {
      w.timer = null;
      if (!sender.isDestroyed()) sender.send(EVENT_CHANNELS.onGitChanged);
    }, GIT_WATCH_DEBOUNCE_MS);
  };

  const add = (dir: string, recursive: boolean) => {
    try {
      const fsw = fs.watch(dir, { recursive }, (_evt, filename) => {
        if (isRelevantGitEvent(filename ? String(filename) : null)) fire();
      });
      fsw.on("error", (err) => console.error("[git-watcher]", dir, err));
      w.watchers.push(fsw);
    } catch (err) {
      console.error("[git-watcher] cannot watch", dir, err);
    }
  };

  // The git dir itself (HEAD, index, packed-refs, FETCH_HEAD, MERGE_HEAD, …),
  // non-recursive so objects/ is never traversed.
  add(dirs.gitDir, false);
  // Refs (branches, tags, remotes) live in the common dir for worktrees.
  add(path.join(dirs.commonDir, "refs"), true);
  if (dirs.commonDir !== dirs.gitDir) {
    // Packed refs / shared state changes land in the common dir.
    add(dirs.commonDir, false);
  }

  sender.once("destroyed", () => {
    closeWatcher(id);
    generations.delete(id);
  });
}

export function unwatchGitRepo(sender: WebContents): void {
  const id = sender.id;
  generations.set(id, (generations.get(id) ?? 0) + 1);
  closeWatcher(id);
}
