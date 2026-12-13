import {
  setProject,
  closeProject as closeProjectReducer,
  ProjectAPIState,
  setLoading,
} from "./project-api.slice";

import { store } from "@/app/store";
import {
  closeAllTabs,
  closeTabsOfOtherProject,
  restoreTabs,
} from "../editor-api/open-tabs";
import { clearActiveContext } from "../GUI-api/active-context.slice";
import { confirmLeaveProject } from "../GUI-api/modal-api";
import { addErrorMessage, addOutputMessage } from "../GUI-api/status-panel-api";
import { clearGitInfo } from "../git-api/git-api";
import { clearSearch } from "../search-api/search-api";
import { busyTerminals, closeAllTerminals } from "../terminal-api/terminal-api";
import {
  forgetLastProject,
  getLastProject,
  isProjectGone,
  rememberLastProject,
} from "./last-project.core";

// Every open/close request gets a number when it starts; `committedRequest` is
// the number of the last one that actually replaced or closed the project.
// An open is superseded once a newer request has committed: it then must not
// touch anything. A newer request that fails or is cancelled supersedes
// nothing, so an open still loading (e.g. the startup restore) carries on.
let requestSeq = 0;
let committedRequest = 0;

/**
 * Opens a project from a specified folder, or prompts the user to select a folder if none is provided.
 *
 * @param {string} [folder] - The path to the project folder. If not provided, a folder selection dialog will be opened.
 * @returns {Promise<void>}
 */
export const openProject = async (
  folder?: string,
  { restoring = false }: { restoring?: boolean } = {}
) => {
  const request = ++requestSeq;
  const isCurrent = () => committedRequest <= request;
  try {
    store.dispatch(setLoading(true));
    const selectedFolder = folder
      ? folder
      : await window.project.openFolderDialog();

    if (selectedFolder) {
      const project: ProjectAPIState = {
        projectName: null,
        projectStructure: null,
        folderPath: selectedFolder,
        plugins: null,
        loading: false,
      };

      project.projectStructure = await window.project.getProjectStructure(
        selectedFolder
      );
      if (!isCurrent()) return;

      project.projectName = await window.project.getProjectName(selectedFolder);
      if (!isCurrent()) return;

      if (project.projectName === "")
        addErrorMessage(
          "Project does not specify project_name property in /project.yaml file.",
          "warning"
        );

      project.plugins = await window.project.getPlugins(selectedFolder);
      if (!isCurrent()) return;

      if (store.getState().projectAPI.folderPath !== selectedFolder) {
        // Still the old project here, so saving writes into its folder.
        const busy = await busyTerminals();
        if (!isCurrent()) return;
        const leave = await confirmLeaveProject(busy);
        if (!isCurrent()) return;
        if (!leave) {
          store.dispatch(setLoading(false));
          return;
        }
      }

      // Committed: from here on this is the project, and any older open still
      // loading is superseded.
      committedRequest = request;
      if (store.getState().projectAPI.folderPath !== selectedFolder) {
        clearGitInfo();
        // Shells run in the old project's folder.
        closeAllTerminals();
      }
      // A previous project's search state (query, result ids) is relative to
      // the old folder; switching projects goes through here without
      // closeProject, and this also invalidates in-flight searches.
      clearSearch();
      closeTabsOfOtherProject(selectedFolder);
      store.dispatch(setProject(project));
      rememberLastProject(window.localStorage, selectedFolder);
      await restoreTabs(selectedFolder, isCurrent);
      if (!isCurrent()) return;

      // The Repo panel (always mounted) refreshes its own git state via a
      // useEffect on the project folder, so no explicit fetch is needed here.

      addOutputMessage(`Opening project: ${project.projectName}`);
    } else {
      store.dispatch(setLoading(false));
    }
  } catch (error) {
    if (!isCurrent()) return;
    const message = (error as Error)?.message ?? String(error);
    console.error("Error:", message);
    // A remembered project that is gone is forgotten, or every launch would
    // fail the same way. Otherwise it is kept: the failed folder may be a
    // different one, or only temporarily unavailable (e.g. a drive that is
    // not mounted yet). A project already open stays open, with its tabs.
    if (restoring && isProjectGone(message)) {
      forgetLastProject(window.localStorage);
      addErrorMessage(
        `The last project could not be reopened and is no longer remembered: ${message}`,
        "warning"
      );
    } else addErrorMessage(message, "error");
    store.dispatch(setLoading(false));
  }
};

/**
 * Reopens the project that was open when the app last quit, if any. Called
 * once at renderer startup.
 */
export const restoreLastProject = async () => {
  const folder = getLastProject(window.localStorage);
  if (folder) await openProject(folder, { restoring: true });
};

/**
 * Closes the currently open project.  Dispatches actions to close the editor and project.
 * Asks first if there are unsaved edits.
 *
 * @returns {Promise<boolean>} False if the user cancelled.
 */
export const closeProject = async (): Promise<boolean> => {
  const request = ++requestSeq;
  if (!(await confirmLeaveProject(await busyTerminals()))) return false;
  // A newer request committed while the user was asked.
  if (committedRequest > request) return false;
  committedRequest = request;
  const projectName = store.getState().projectAPI.projectName;
  closeAllTabs();
  store.dispatch(closeProjectReducer());
  forgetLastProject(window.localStorage);
  store.dispatch(clearActiveContext());
  clearGitInfo();
  clearSearch();
  closeAllTerminals();
  addOutputMessage(`Project closed: ${projectName}`);
  return true;
};

/**
 * Creates a new project in the specified folder with the given project name.
 *
 * @param {string} folder - The path to the folder where the project should be created.
 * @param {string} projectName - The name of the project.
 * @returns {Promise<void>}
 */
export const createProject = async (folder: string, projectName: string) => {
  try {
    if (!(await closeProject())) return;
    store.dispatch(setLoading(true));
    await window.project.createProject({ folderPath: folder, projectName });
    await openProject(folder);
  } catch (error) {
    console.error("Error:", (error as Error).message);
    addErrorMessage((error as Error).message, "error");
    store.dispatch(closeProjectReducer());
  }
};
