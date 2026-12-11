import { store } from "@/app/store";
import { addErrorMessage } from "../GUI-api/status-panel-api";
import { selectProjectPath } from "./project-api.selectors";

/** Menu label, worded the way each OS names its file manager. */
export const REVEAL_LABEL = /mac/i.test(navigator.platform)
  ? "Reveal in Finder"
  : /win/i.test(navigator.platform)
    ? "Reveal in File Explorer"
    : "Reveal in File Manager";

/** Shows a project file or folder, selected, in the OS file manager. */
export const revealInFileManager = async (id: string): Promise<void> => {
  const folderPath = selectProjectPath(store.getState());
  if (!folderPath) return;
  try {
    const error = await window.project.showInFileManager({
      filePath: id,
      folderPath,
    });
    if (error) addErrorMessage(error, "error");
  } catch (error) {
    addErrorMessage((error as Error).message, "error");
  }
};
