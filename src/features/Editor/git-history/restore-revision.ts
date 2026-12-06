import { parseDocument } from "yaml";
import { store } from "@/app/store";
import { setFileContent } from "@/API/editor-api/editor-api.slice";
import { scheduleFormSyncFromContent } from "@/API/editor-api/editor-api";
import { recordFormHistory } from "@/API/editor-api/editor-history.slice";

/**
 * "Restore this version": loads a past revision's text into the open file as
 * an unsaved edit. Never writes to disk or to the repository — the user saves
 * (or undoes / closes without saving) as with any other edit.
 *
 * Goes through the same pipeline as a SOURCE edit (CLAUDE.md "Live
 * SOURCE↔FORM Sync"), so every pane follows:
 * - `setFileContent({ fromSource: true })` makes the text the latest edit
 *   (`isDirty` + `contentDirty`), so a save persists exactly the restored text
 *   — comments and formatting included — and reconciles it into the form.
 *   Monaco's change listener is not involved: its external-content effect
 *   applies the new text with a bracketed full-range `pushEditOperations`,
 *   so the restore is one step on Monaco's native undo stack (Ctrl+Z in
 *   SOURCE reverts it).
 * - `scheduleFormSyncFromContent` re-parses it into `editorForms` (debounced
 *   like typing) and bumps `formSync`, remounting the FORM with the restored
 *   data. Before that, the current form is recorded as a FORM undo step so
 *   mod+z outside Monaco also reverts the restore. Skipped when the restored
 *   text doesn't parse (the form then keeps its data; a save still writes the
 *   restored text and warns, as for any invalid SOURCE edit).
 * - Drawio / canvas / markdown panes read `content` and follow on their own
 *   (the drawio frame pushes it into the iframe like any SOURCE edit).
 */
export function restoreRevisionContent(fileId: string, content: string): void {
  const state = store.getState();
  const form = state.editorForms[fileId];
  if (form !== undefined && parseDocument(content).errors.length === 0) {
    store.dispatch(recordFormHistory({ fileId, snapshot: form }));
  }
  store.dispatch(setFileContent({ fileId, content, fromSource: true }));
  scheduleFormSyncFromContent(fileId);
}
