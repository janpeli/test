import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import "@xterm/xterm/css/xterm.css";

import { store } from "@/app/store";
import { setActiveList, setPanelVisible } from "@/API/GUI-api/status-panel.slice";
import { addErrorMessage } from "@/API/GUI-api/status-panel-api";
import { eventToChord } from "@/lib/shortcuts/shortcuts.core";
import { buildTerminalTheme } from "@/lib/terminal/terminal-theme.core";
import { TERMINAL_PASSTHROUGH_CHORDS } from "@/lib/terminal/terminal-chords";
import {
  setActiveTerminal,
  terminalAdded,
  terminalRemoved,
} from "./terminal.slice";

// Integrated terminal, renderer side. Each tab owns an xterm instance that
// lives here, outside React: the view only attaches/detaches its host element
// (attachTerminal), so hiding the panel, switching tabs or remounting never
// loses scrollback or kills the shell. The shell itself is a node-pty session
// in the main process (electron/src/project/terminal.ts), addressed by ptyId.

const isMac =
  typeof navigator !== "undefined" &&
  /mac/i.test(navigator.platform || navigator.userAgent || "");

interface Instance {
  key: number;
  term: Terminal;
  fit: FitAddon;
  /** Element xterm renders into; moved between view containers. */
  host: HTMLDivElement;
  opened: boolean;
  ptyId: number | null;
  /** Keystrokes typed before the pty finished spawning. */
  pendingInput: string;
  disposed: boolean;
}

const instances = new Map<number, Instance>();
const byPty = new Map<number, Instance>();
/** Output for pty ids whose terminalCreate reply has not arrived yet. */
const earlyOutput = new Map<number, string>();
/**
 * Flow control: output chars xterm has parsed but not yet acknowledged to
 * main, per pty. Acked in batches; main pauses a pty with too much unacked
 * output (see terminal.ts HIGH_WATER/LOW_WATER, which assume this batch).
 */
const TERMINAL_ACK_BATCH = 5000;
const pendingAcks = new Map<number, number>();

function ackParsed(ptyId: number, chars: number) {
  if (!byPty.has(ptyId)) {
    pendingAcks.delete(ptyId);
    return; // closed or exited: nothing left to resume
  }
  const total = (pendingAcks.get(ptyId) ?? 0) + chars;
  if (total < TERMINAL_ACK_BATCH) {
    pendingAcks.set(ptyId, total);
    return;
  }
  pendingAcks.delete(ptyId);
  void window.project.terminalAck(ptyId, total).catch(() => {});
}

/** Writes pty output and acks it once xterm has parsed it. */
function writeOutput(inst: Instance, ptyId: number, data: string) {
  inst.term.write(data, () => ackParsed(ptyId, data.length));
}

let nextKey = 1;
let nextNumber = 1;
let wired = false;

function readAppearance() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return {
    theme: buildTerminalTheme({
      background: v("--background"),
      foreground: v("--foreground"),
      primary: v("--primary"),
    }),
    fontFamily: v("--app-font-mono") || "monospace",
    fontSize: store.getState().editorFontSizeAPI.fontSize,
  };
}

function applyAppearance() {
  const { theme, fontFamily, fontSize } = readAppearance();
  for (const inst of instances.values()) {
    inst.term.options.theme = theme;
    inst.term.options.fontFamily = fontFamily;
    inst.term.options.fontSize = fontSize;
    fitIfVisible(inst);
  }
}

/** One-time global wiring: pty events, theme/font changes. */
function ensureWired() {
  if (wired) return;
  wired = true;

  window.project.onTerminalData((id, data) => {
    const inst = byPty.get(id);
    if (inst) writeOutput(inst, id, data);
    else earlyOutput.set(id, (earlyOutput.get(id) ?? "") + data);
  });

  window.project.onTerminalExit((id, exitCode, signal) => {
    earlyOutput.delete(id);
    pendingAcks.delete(id);
    const inst = byPty.get(id);
    if (!inst) return;
    byPty.delete(id);
    inst.ptyId = null;
    if (exitCode === 0 && !signal) {
      // `exit` typed in the shell: close the tab, like VS Code.
      closeTerminal(inst.key);
    } else {
      // Keep the tab (and its scrollback) so the failure can be read. On Unix
      // a signal death reports exitCode 0 plus the signal.
      const how = signal ? `was killed by signal ${signal}` : `exited with code ${exitCode}`;
      inst.term.write(`\r\n\x1b[2m[Process ${how}]\x1b[0m\r\n`);
    }
  });

  // Theme and app-font changes are classes on <html> (see theme.md).
  new MutationObserver(applyAppearance).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  let fontSize = store.getState().editorFontSizeAPI.fontSize;
  store.subscribe(() => {
    const next = store.getState().editorFontSizeAPI.fontSize;
    if (next !== fontSize) {
      fontSize = next;
      applyAppearance();
    }
  });
  // Web fonts may finish loading after a terminal opened: re-measure.
  void document.fonts?.ready.then(applyAppearance);
}

function fitIfVisible(inst: Instance) {
  if (!inst.opened || inst.disposed) return;
  if (inst.host.clientWidth === 0 || inst.host.clientHeight === 0) return;
  try {
    inst.fit.fit();
  } catch {
    /* renderer not ready yet */
  }
}

function sendInput(inst: Instance, data: string) {
  if (inst.disposed) return;
  if (inst.ptyId === null) inst.pendingInput += data;
  else void window.project.terminalWrite(inst.ptyId, data);
}

/**
 * Keys xterm should not handle itself. Returning false lets the event bubble
 * to the window shortcut handler (terminal chords) or marks it handled here.
 */
function handleKey(inst: Instance, e: KeyboardEvent): boolean {
  // Our own synthetic keyup (see resetKeyState): xterm has already cleared
  // its key state by the time it asks us; stop it doing anything else.
  if (!e.isTrusted) return false;
  const isDown = e.type === "keydown";
  const plainMods = !e.altKey && !(isMac ? e.ctrlKey : e.metaKey);

  // App chords that work inside the terminal (toggle/new terminal).
  if (TERMINAL_PASSTHROUGH_CHORDS.has(eventToChord(e, isMac))) return false;

  // Shift+Enter → ESC CR: Claude Code (and other TUIs) read it as "newline
  // in the prompt" rather than "submit".
  if (e.key === "Enter" && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (isDown) sendInput(inst, "\x1b\r");
    e.preventDefault();
    return false;
  }

  if (isMac) return true; // ⌘C / ⌘V go through the native copy/paste events.

  const ctrlShift = e.ctrlKey && e.shiftKey && plainMods;
  const key = e.key.toLowerCase();
  // Ctrl+Shift+C copies; Ctrl+C copies too when there is a selection
  // (otherwise it stays SIGINT).
  if (
    (ctrlShift && key === "c") ||
    (e.ctrlKey && !e.shiftKey && plainMods && key === "c" && inst.term.hasSelection())
  ) {
    if (isDown && inst.term.hasSelection()) {
      void navigator.clipboard.writeText(inst.term.getSelection());
      if (!e.shiftKey) inst.term.clearSelection();
    }
    e.preventDefault();
    return false;
  }
  // Ctrl+Shift+V pastes (plain Ctrl+V stays with the shell: Claude Code uses
  // it to paste images).
  if (ctrlShift && key === "v") {
    if (isDown) {
      void navigator.clipboard.readText().then((text) => {
        if (text && !inst.disposed) inst.term.paste(text);
      });
    }
    e.preventDefault();
    return false;
  }
  return true;
}

function focusActive() {
  const key = store.getState().terminal.activeKey;
  const inst = key === null ? undefined : instances.get(key);
  if (!inst) return;
  // Wait for the panel/tab to become visible before focusing and fitting.
  requestAnimationFrame(() => {
    fitIfVisible(inst);
    inst.term.focus();
  });
}

function showTerminalPanel() {
  store.dispatch(setPanelVisible(true));
  store.dispatch(setActiveList("Terminal"));
}

/** Opens a new terminal tab in the project folder and focuses it. */
export async function newTerminal(): Promise<void> {
  const cwd = store.getState().projectAPI.folderPath;
  if (!cwd) {
    addErrorMessage("Open a project to start a terminal.", "info");
    return;
  }
  ensureWired();

  const { theme, fontFamily, fontSize } = readAppearance();
  const term = new Terminal({
    allowProposedApi: true, // unicode11 addon
    cursorBlink: true,
    scrollback: 5000,
    theme,
    fontFamily,
    fontSize,
    // OSC 8 hyperlinks (Claude Code, `ls --hyperlink`, gcc). xterm's default
    // handler shows a confirm() and opens a blank window it then navigates,
    // leaving that window behind; hand the URL to window.open like below.
    linkHandler: {
      activate: (_e, uri) => window.open(uri),
      allowNonHttpProtocols: false,
    },
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  // Pass the URL to window.open directly: main's setWindowOpenHandler denies
  // it and opens http(s) in the system browser. The addon's default handler
  // opens a blank window first (allowed for drawio) and would leave it behind.
  term.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri)));
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = "11";

  const host = document.createElement("div");
  host.style.width = "100%";
  host.style.height = "100%";

  const inst: Instance = {
    key: nextKey++,
    term,
    fit,
    host,
    opened: false,
    ptyId: null,
    pendingInput: "",
    disposed: false,
  };
  instances.set(inst.key, inst);

  term.attachCustomKeyEventHandler((e) => handleKey(inst, e));
  term.onData((data) => sendInput(inst, data));
  term.onResize(({ cols, rows }) => {
    if (inst.ptyId !== null) void window.project.terminalResize(inst.ptyId, cols, rows);
  });

  store.dispatch(terminalAdded({ key: inst.key, title: `Terminal ${nextNumber++}` }));
  showTerminalPanel();
  focusActive();

  try {
    const { id } = await window.project.terminalCreate(cwd, term.cols, term.rows);
    if (inst.disposed) {
      void window.project.terminalKill(id);
      earlyOutput.delete(id);
      return;
    }
    inst.ptyId = id;
    byPty.set(id, inst);
    startBusyPolling();
    const early = earlyOutput.get(id);
    if (early) {
      earlyOutput.delete(id);
      writeOutput(inst, id, early);
    }
    // The view may have fitted while the shell was starting.
    void window.project.terminalResize(id, term.cols, term.rows);
    if (inst.pendingInput) {
      void window.project.terminalWrite(id, inst.pendingInput);
      inst.pendingInput = "";
    }
  } catch (error) {
    const message = (error as Error)?.message ?? String(error);
    term.write(`\x1b[31mCould not start the shell: ${message}\x1b[0m\r\n`);
  }
}

/** Kills the shell (if running) and removes the tab. */
export function closeTerminal(key: number) {
  const inst = instances.get(key);
  if (!inst) return;
  // Only hand focus to the next terminal if this one had it: a background
  // shell exiting must not pull focus from the editor.
  const hadFocus = inst.host.contains(document.activeElement);
  inst.disposed = true;
  instances.delete(key);
  if (inst.ptyId !== null) {
    byPty.delete(inst.ptyId);
    pendingAcks.delete(inst.ptyId);
    void window.project.terminalKill(inst.ptyId);
  }
  inst.term.dispose();
  inst.host.remove();
  store.dispatch(terminalRemoved(key));

  const state = store.getState();
  if (state.terminal.tabs.length === 0) {
    nextNumber = 1;
    // Last terminal gone while it was on screen: close the panel (VS Code).
    if (state.statusPanel.activeList === "Terminal") {
      store.dispatch(setPanelVisible(false));
    }
  } else if (
    hadFocus &&
    state.statusPanel.showPanel &&
    state.statusPanel.activeList === "Terminal"
  ) {
    focusActive();
  }
}

/**
 * Foreground programs still running in this window's terminals (empty when
 * every shell is idle or none is open). Used to confirm closing the project.
 */
export async function busyTerminals(): Promise<string[]> {
  if (![...instances.values()].some((i) => i.ptyId !== null)) return [];
  try {
    return await window.project.terminalBusy();
  } catch {
    return [];
  }
}

// The window-close guard runs in `beforeunload`, which cannot wait for IPC,
// so it reads a busy list kept fresh by polling while any shell is alive.
const BUSY_POLL_MS = 1000;
let busyCache: string[] = [];
let busyTimer: ReturnType<typeof setInterval> | null = null;

function startBusyPolling() {
  if (busyTimer) return;
  busyTimer = setInterval(() => {
    if (byPty.size === 0) {
      busyCache = [];
      if (busyTimer) clearInterval(busyTimer);
      busyTimer = null;
      return;
    }
    void window.project
      .terminalBusy()
      .then((busy) => {
        busyCache = byPty.size === 0 ? [] : busy;
      })
      .catch(() => {});
  }, BUSY_POLL_MS);
}

/**
 * Last known busy terminals (at most ~1s old), for synchronous callers such
 * as the window-close guard. Use busyTerminals() where awaiting is possible.
 */
export function busyTerminalsCached(): string[] {
  return byPty.size === 0 ? [] : busyCache;
}

/** Closes every terminal (project closed or switched). */
export function closeAllTerminals() {
  for (const key of [...instances.keys()]) closeTerminal(key);
}

export function selectTerminal(key: number) {
  store.dispatch(setActiveTerminal(key));
  focusActive();
}

function terminalHasFocus(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLElement && el.closest(".xterm") !== null;
}

/**
 * Shows the terminal tab and focuses the active terminal, starting one if
 * none is open (and a project is).
 */
export function showTerminal() {
  const state = store.getState();
  if (state.terminal.tabs.length === 0) {
    if (state.projectAPI.folderPath) void newTerminal();
    else showTerminalPanel();
    return;
  }
  showTerminalPanel();
  focusActive();
}

/**
 * Ctrl+`: focused terminal → hide the panel; otherwise show the terminal
 * (creating one if none is open) and focus it.
 */
export function toggleTerminal() {
  const state = store.getState();
  const onScreen =
    state.statusPanel.showPanel && state.statusPanel.activeList === "Terminal";
  if (onScreen && terminalHasFocus()) {
    store.dispatch(setPanelVisible(false));
    return;
  }
  showTerminal();
}

/**
 * xterm ignores composed `insertText` input (IME, emoji picker, compose
 * sequences) between a keydown and its keyup. A shortcut that moves focus to
 * another terminal (Ctrl+Shift+`, a chip click right after one) delivers the
 * keyup elsewhere, leaving this terminal stuck "mid-key". A synthetic keyup on
 * focus clears that; handleKey swallows it so nothing else happens.
 */
function resetKeyState(inst: Instance) {
  inst.term.textarea?.dispatchEvent(new KeyboardEvent("keyup"));
}

/**
 * Mounts terminal `key` into `container` (opening xterm on first use) and
 * keeps it fitted to the container. Returns the detach function.
 */
export function attachTerminal(key: number, container: HTMLElement): () => void {
  const inst = instances.get(key);
  if (!inst) return () => {};
  container.appendChild(inst.host);
  if (!inst.opened) {
    inst.term.open(inst.host);
    inst.opened = true;
    inst.term.textarea?.addEventListener("focus", () => resetKeyState(inst));
  }
  const observer = new ResizeObserver(() => fitIfVisible(inst));
  observer.observe(container);
  fitIfVisible(inst);
  return () => {
    observer.disconnect();
    if (inst.host.parentElement === container) container.removeChild(inst.host);
  };
}
