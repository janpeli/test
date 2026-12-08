import { store } from "@/app/store";
import { Commands } from "..";
import {
  setFileActiveViews,
  setFileCompareTarget,
  setOpenFileId,
} from "./editor-api.slice";
import { openFileById } from "./editor-api";
import { selectAnyEditedFileById } from "./editor-api.selectors";
import { selectCompareSelection, setCompareSelection } from "./compare.slice";
import { addErrorMessage } from "../GUI-api/status-panel-api";
import { findProjectStructureById } from "../project-api/utils";
import { isExternalOpenFile } from "@/lib/external-files/external-file-types.core";
import type { ProjectStructure } from "electron/src/project";
import {
  baseName,
  canCompareWithSelected,
  withoutView,
  type CompareTarget,
} from "@/features/Editor/compare/compare.core";

/**
 * COMPARE pane actions: pick what an open file is compared against. The right
 * side is always the file's live content; see compare-editor.tsx.
 */

/** Activates an open file, or opens it. False when it couldn't be opened. */
const openOrActivate = async (fileId: string): Promise<boolean> => {
  if (selectAnyEditedFileById(store.getState(), fileId)) {
    store.dispatch(setOpenFileId(fileId));
  } else {
    try {
      await openFileById(fileId);
    } catch (e) {
      addErrorMessage(
        `Could not open "${fileId}" for compare: ${e instanceof Error ? e.message : String(e)}`,
        "error"
      );
      return false;
    }
  }
  return !!selectAnyEditedFileById(store.getState(), fileId);
};

/** Opens `fileId` (if needed) with its COMPARE pane showing `target`. */
export const openCompare = async (
  fileId: string,
  target: CompareTarget
): Promise<void> => {
  if (!(await openOrActivate(fileId))) return;
  store.dispatch(setFileCompareTarget({ fileId, target }));
};

/** Compares `fileId` (right) with another project file `otherId` (left). */
export const compareFiles = (fileId: string, otherId: string) =>
  openCompare(fileId, { kind: "file", fileId: otherId });

/** Compares a file's live content with its last-saved version on disk. */
export const compareWithSaved = (fileId: string) =>
  openCompare(fileId, { kind: "saved" });

/** Compares a file with the current clipboard text (captured now). */
export const compareWithClipboard = async (fileId: string): Promise<void> => {
  let text: string;
  try {
    text = await navigator.clipboard.readText();
  } catch (e) {
    addErrorMessage(
      `Could not read the clipboard: ${e instanceof Error ? e.message : String(e)}`,
      "error"
    );
    return;
  }
  const time = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  await openCompare(fileId, { kind: "text", text, label: `Clipboard (${time})` });
};

/** Remembers `fileId` as the left side of a later "Compare with 'X'". */
export const selectForCompare = (fileId: string | undefined) => {
  store.dispatch(setCompareSelection(fileId));
};

/** Compares `fileId` with the file picked by "Select for Compare". */
export const compareWithSelected = async (fileId: string): Promise<void> => {
  const selected = selectCompareSelection(store.getState());
  if (!canCompareWithSelected(selected, fileId)) return;
  await compareFiles(fileId, selected);
};

/** Hides a file's COMPARE pane (keeps its target for the next show). */
export const closeCompare = (fileId: string) => {
  const file = selectAnyEditedFileById(store.getState(), fileId);
  if (!file) return;
  store.dispatch(
    setFileActiveViews({
      fileId,
      views: withoutView(file.activeViews, "COMPARE", "SOURCE"),
    })
  );
};

/**
 * "Compare" context-menu commands for a file node / tab: select it, compare
 * it with the selected file, with its saved version, with the clipboard.
 * `isOpen` gates "Compare with Saved" (meaningful only for an edited file).
 */
export function createCompareCommands(fileId: string): Commands {
  const state = store.getState();
  // Files opened in an external application (docx, pdf, ...) can't be compared.
  const structure = state.projectAPI.projectStructure as ProjectStructure | null;
  const sufix =
    (structure && findProjectStructureById(structure, fileId)?.sufix) ||
    fileId.split(".").pop() ||
    "";
  if (isExternalOpenFile(sufix)) return [];
  const selected = selectCompareSelection(state);
  const open = selectAnyEditedFileById(state, fileId);
  const commands: Commands = [
    {
      displayName: "Select for Compare",
      description: "Use this file as the left side of a comparison",
      category: "Compare",
      action: async () => selectForCompare(fileId),
    },
  ];
  if (canCompareWithSelected(selected, fileId)) {
    commands.push({
      displayName: `Compare with '${baseName(selected)}'`,
      description: "Compare this file with the file selected for compare",
      category: "Compare",
      action: () => compareWithSelected(fileId),
    });
  }
  if (open?.isDirty && !open.isNew) {
    commands.push({
      displayName: "Compare with Saved",
      description: "Show unsaved changes",
      category: "Compare",
      action: () => compareWithSaved(fileId),
    });
  }
  commands.push({
    displayName: "Compare with Clipboard",
    description: "Compare this file with the clipboard text",
    category: "Compare",
    action: () => compareWithClipboard(fileId),
  });
  return commands;
}
