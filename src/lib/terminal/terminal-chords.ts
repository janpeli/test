// Chords that keep working while a terminal has focus. Everything else typed
// in a terminal goes to the shell (Ctrl+B/W/Z/J/K… all mean something there,
// e.g. Ctrl+J is newline in Claude Code), so the window shortcut handler skips
// them. Kept in its own module so the shortcut registry and terminal-api can
// both use it without importing each other.

export const TOGGLE_TERMINAL_CHORD = "mod+`";
export const NEW_TERMINAL_CHORD = "mod+shift+`";
// With Shift held, KeyboardEvent.key reports the shifted character.
export const NEW_TERMINAL_ALIAS_CHORD = "mod+shift+~";

export const TERMINAL_PASSTHROUGH_CHORDS: ReadonlySet<string> = new Set([
  TOGGLE_TERMINAL_CHORD,
  NEW_TERMINAL_CHORD,
  NEW_TERMINAL_ALIAS_CHORD,
]);

/** Whether a keyboard event target is inside an xterm.js terminal. */
export function isTerminalTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest(".xterm") !== null;
}
