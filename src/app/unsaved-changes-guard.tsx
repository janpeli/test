import { useEffect } from "react";
import { hasUnsavedChanges } from "@/API/editor-api/editor-api";
import { canCloseWindow, openUnsavedChangesModal } from "@/API/GUI-api/modal-api";
import { busyTerminalsCached } from "@/API/terminal-api/terminal-api";

/**
 * Headless component that blocks window close while any editor has unsaved
 * edits or a terminal is running a program (closing kills it). Electron
 * honors `beforeunload`, but blocking it never shows a native prompt — it
 * just silently cancels the close — so we raise our own confirm modal
 * instead. Mounted once inside the Redux Provider in App.tsx.
 */
export default function UnsavedChangesGuard() {
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (canCloseWindow()) return;
      const unsaved = hasUnsavedChanges();
      // Synchronous: beforeunload cannot await the IPC busy check.
      const busyTerminals = busyTerminalsCached();
      if (!unsaved && busyTerminals.length === 0) return;
      event.preventDefault();
      event.returnValue = false;
      void openUnsavedChangesModal({ unsaved, busyTerminals });
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);
  return null;
}
