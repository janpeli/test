import fs from "node:fs";
import { execFile } from "node:child_process";
import type { WebContents } from "electron";
import type * as Pty from "node-pty";
import { EVENT_CHANNELS } from "./ipc-contract";
import {
  buildTerminalEnv,
  clampDimension,
  isShellBusy,
  parseForegroundPgid,
  resolveShell,
} from "./terminal.core";

// Integrated terminal sessions. Each is a node-pty process owned by the
// webContents that created it: only that window can write/resize/kill it, and
// all of its sessions die with it (or on app quit).

interface Session {
  id: number;
  owner: WebContents;
  proc: Pty.IPty;
  shellFile: string;
  // Output is coalesced per animation-frame-ish tick so a burst (`cat big`)
  // becomes a few IPC messages instead of thousands.
  buffer: string;
  flushTimer: NodeJS.Timeout | null;
  // Flow control: chars sent to the renderer that xterm has not yet parsed
  // (acked via terminalAck). Past HIGH_WATER the pty is paused, so a flood
  // (`yes`, `cat /dev/urandom`) blocks the program instead of growing the
  // renderer's write queue without bound; it resumes below LOW_WATER.
  unacked: number;
  paused: boolean;
}

const FLUSH_MS = 8;
const HIGH_WATER = 100_000;
// Must exceed the renderer's ack batch (TERMINAL_ACK_BATCH, 5000), or a fully
// drained renderer could still hold back enough acks to keep the pty paused.
const LOW_WATER = 10_000;

const sessions = new Map<number, Session>();
const ownersHooked = new Set<number>();
// Bumped on every committed navigation of an owner: a terminalCreate that
// started on the previous page must not register a shell for the new one.
const ownerGeneration = new Map<number, number>();
let nextId = 1;

// node-pty loads its native pty.node as soon as it is required. Loaded on the
// first terminal, not at startup: a missing or wrong-ABI binary (Electron
// upgraded, rebuild skipped) must only break the terminal, not the whole app.
let ptyModule: typeof Pty | null = null;
function loadPty(): typeof Pty {
  if (ptyModule) return ptyModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    ptyModule = require("node-pty") as typeof Pty;
  } catch (error) {
    const message = (error as Error)?.message ?? String(error);
    throw new Error(`Terminal support (node-pty) failed to load: ${message}`, { cause: error });
  }
  return ptyModule;
}

function flush(s: Session) {
  s.flushTimer = null;
  if (!s.buffer) return;
  const data = s.buffer;
  s.buffer = "";
  if (s.owner.isDestroyed()) return;
  s.owner.send(EVENT_CHANNELS.onTerminalData, s.id, data);
  s.unacked += data.length;
  if (!s.paused && s.unacked > HIGH_WATER && sessions.has(s.id)) {
    s.paused = true;
    try {
      s.proc.pause();
    } catch {
      /* pty already gone */
    }
  }
}

function ownedSession(sender: WebContents, id: unknown): Session | undefined {
  if (typeof id !== "number") return undefined;
  const s = sessions.get(id);
  return s && s.owner === sender ? s : undefined;
}

function hookOwner(owner: WebContents) {
  if (ownersHooked.has(owner.id)) return;
  ownersHooked.add(owner.id);
  const ownerId = owner.id;
  const cleanup = () => {
    ownersHooked.delete(ownerId);
    ownerGeneration.delete(ownerId);
    for (const s of [...sessions.values()]) if (s.owner === owner) killSession(s);
  };
  owner.once("destroyed", cleanup);
  // A renderer reload loses all terminal UI state: don't leave orphan shells.
  // `did-navigate` (main frame, cross-document, committed) rather than
  // `did-start-navigation`, which fires before `will-navigate` and so also
  // for navigations guardNavigation then cancels (link clicks, file drops).
  owner.on("did-navigate", () => {
    ownerGeneration.set(ownerId, (ownerGeneration.get(ownerId) ?? 0) + 1);
    for (const s of [...sessions.values()]) if (s.owner === owner) killSession(s);
  });
}

function killSession(s: Session) {
  sessions.delete(s.id);
  if (s.flushTimer) clearTimeout(s.flushTimer);
  try {
    s.proc.kill();
  } catch {
    /* already exited */
  }
}

export async function terminalCreate(
  sender: WebContents,
  cwd: string,
  cols: number,
  rows: number
): Promise<{ id: number; shell: string }> {
  // Hook before the await so a reload during it is seen (generation bump).
  hookOwner(sender);
  const generation = ownerGeneration.get(sender.id) ?? 0;
  const stat = await fs.promises.stat(cwd).catch(() => null);
  if (!stat?.isDirectory()) throw new Error(`Not a directory: ${cwd}`);
  // The window closed or reloaded meanwhile: nobody could ever see or kill
  // this shell. (pty.spawn below is synchronous, so this is the only gap.)
  if (sender.isDestroyed() || (ownerGeneration.get(sender.id) ?? 0) !== generation) {
    throw new Error("Window closed or reloaded before the terminal started");
  }

  const pty = loadPty();
  const shell = resolveShell(process.env, process.platform);
  const proc = pty.spawn(shell.file, shell.args, {
    name: "xterm-256color",
    cols: clampDimension(cols, 80),
    rows: clampDimension(rows, 24),
    cwd,
    env: buildTerminalEnv(process.env),
  });

  const s: Session = {
    id: nextId++,
    owner: sender,
    proc,
    shellFile: shell.file,
    buffer: "",
    flushTimer: null,
    unacked: 0,
    paused: false,
  };
  sessions.set(s.id, s);

  proc.onData((data) => {
    s.buffer += data;
    if (!s.flushTimer) s.flushTimer = setTimeout(() => flush(s), FLUSH_MS);
  });
  proc.onExit(({ exitCode, signal }) => {
    if (s.flushTimer) clearTimeout(s.flushTimer);
    flush(s);
    sessions.delete(s.id);
    if (!sender.isDestroyed()) sender.send(EVENT_CHANNELS.onTerminalExit, s.id, exitCode, signal ?? 0);
  });

  return { id: s.id, shell: shell.file };
}

export function terminalWrite(sender: WebContents, id: number, data: string) {
  const s = ownedSession(sender, id);
  if (s && typeof data === "string") s.proc.write(data);
}

/** The renderer finished parsing `chars` of session `id`'s output. */
export function terminalAck(sender: WebContents, id: number, chars: number) {
  const s = ownedSession(sender, id);
  if (!s || typeof chars !== "number" || !Number.isFinite(chars) || chars <= 0) return;
  s.unacked = Math.max(0, s.unacked - chars);
  if (s.paused && s.unacked < LOW_WATER) {
    s.paused = false;
    try {
      s.proc.resume();
    } catch {
      /* pty already gone */
    }
  }
}

export function terminalResize(sender: WebContents, id: number, cols: number, rows: number) {
  const s = ownedSession(sender, id);
  if (!s) return;
  try {
    s.proc.resize(clampDimension(cols, 80), clampDimension(rows, 24));
  } catch {
    /* pty already gone */
  }
}

export function terminalKill(sender: WebContents, id: number) {
  const s = ownedSession(sender, id);
  if (s) killSession(s);
}

/** The terminal's foreground process group of shell `pid`, or null. */
async function foregroundPgid(pid: number): Promise<number | null> {
  if (process.platform === "linux") {
    const stat = await fs.promises.readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
    return parseForegroundPgid(stat);
  }
  // macOS (and other BSDs): no /proc.
  return new Promise((resolve) => {
    execFile("ps", ["-o", "tpgid=", "-p", String(pid)], { timeout: 2000 }, (err, stdout) => {
      const n = Number(String(stdout).trim());
      resolve(!err && Number.isInteger(n) && n > 0 ? n : null);
    });
  });
}

/**
 * Foreground process names of the sender's terminals that are running
 * something other than their idle shell (see isShellBusy).
 */
export async function terminalBusy(sender: WebContents): Promise<string[]> {
  const owned = [...sessions.values()].filter((s) => s.owner === sender);
  const results = await Promise.all(
    owned.map(async (s) => {
      const fg = process.platform === "win32" ? null : await foregroundPgid(s.proc.pid);
      // Exited while we looked: nothing left to interrupt.
      if (!sessions.has(s.id)) return null;
      if (!isShellBusy(fg, s.proc.pid, process.platform)) return null;
      let name = "";
      try {
        name = s.proc.process;
      } catch {
        /* pty already gone */
      }
      return name || s.shellFile;
    })
  );
  return results.filter((n): n is string => n !== null);
}

export function killAllTerminals() {
  for (const s of [...sessions.values()]) killSession(s);
}
