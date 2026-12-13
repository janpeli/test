import fs from "node:fs";
import type { WebContents } from "electron";
import * as pty from "node-pty";
import { EVENT_CHANNELS } from "./ipc-contract";
import { buildTerminalEnv, clampDimension, resolveShell } from "./terminal.core";

// Integrated terminal sessions. Each is a node-pty process owned by the
// webContents that created it: only that window can write/resize/kill it, and
// all of its sessions die with it (or on app quit).

interface Session {
  id: number;
  owner: WebContents;
  proc: pty.IPty;
  // Output is coalesced per animation-frame-ish tick so a burst (`cat big`)
  // becomes a few IPC messages instead of thousands.
  buffer: string;
  flushTimer: NodeJS.Timeout | null;
}

const FLUSH_MS = 8;

const sessions = new Map<number, Session>();
const ownersHooked = new Set<number>();
let nextId = 1;

function flush(s: Session) {
  s.flushTimer = null;
  if (!s.buffer) return;
  const data = s.buffer;
  s.buffer = "";
  if (!s.owner.isDestroyed()) s.owner.send(EVENT_CHANNELS.onTerminalData, s.id, data);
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
    for (const s of [...sessions.values()]) if (s.owner === owner) killSession(s);
  };
  owner.once("destroyed", cleanup);
  // A renderer reload loses all terminal UI state: don't leave orphan shells.
  owner.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      for (const s of [...sessions.values()]) if (s.owner === owner) killSession(s);
    }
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
  const stat = await fs.promises.stat(cwd).catch(() => null);
  if (!stat?.isDirectory()) throw new Error(`Not a directory: ${cwd}`);

  const shell = resolveShell(process.env, process.platform);
  const proc = pty.spawn(shell.file, shell.args, {
    name: "xterm-256color",
    cols: clampDimension(cols, 80),
    rows: clampDimension(rows, 24),
    cwd,
    env: buildTerminalEnv(process.env),
  });

  const s: Session = { id: nextId++, owner: sender, proc, buffer: "", flushTimer: null };
  sessions.set(s.id, s);
  hookOwner(sender);

  proc.onData((data) => {
    s.buffer += data;
    if (!s.flushTimer) s.flushTimer = setTimeout(() => flush(s), FLUSH_MS);
  });
  proc.onExit(({ exitCode }) => {
    if (s.flushTimer) clearTimeout(s.flushTimer);
    flush(s);
    sessions.delete(s.id);
    if (!sender.isDestroyed()) sender.send(EVENT_CHANNELS.onTerminalExit, s.id, exitCode);
  });

  return { id: s.id, shell: shell.file };
}

export function terminalWrite(sender: WebContents, id: number, data: string) {
  const s = ownedSession(sender, id);
  if (s && typeof data === "string") s.proc.write(data);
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

export function killAllTerminals() {
  for (const s of [...sessions.values()]) killSession(s);
}
