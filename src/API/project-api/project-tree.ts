import {
  addProjectStructure,
  removeProjectStructure,
  renameProjectStructure,
  replacePlugins,
  setProjectStructure,
} from "./project-api.slice";
import { splitName, composeRenamed } from "@/lib/rename/rename-name.core";
import { uniqueCopyName } from "@/lib/copy/copy-name.core";

import { store } from "@/app/store";
import {
  addEditedFile,
  updateEditedFileId,
} from "../editor-api/editor-api.slice";
import { Plugin, ProjectStructure } from "electron/src/project";
import {
  findProjectStructureById,
  getPluginforFileID,
  PROJECT_ROOT_ID,
  validateNewChildName,
} from "./utils";
import {
  update_MAIN_SIDEBAR_PLUGINS_TREE,
  update_MAIN_SIDEBAR_TREES,
} from "../GUI-api/main-sidebar-api";
import { addErrorMessage, addOutputMessage } from "../GUI-api/status-panel-api";
import yaml from "yaml";
import { updateFormData, renameFormId } from "../editor-api/editor-forms.slice";
import { renameFormHistoryId } from "../editor-api/editor-history.slice";
import { closeFile, createEditedFile, saveEditedFile } from "../editor-api/editor-api";
import { DRAWIO_EMPTY_DIAGRAM } from "@/features/Editor/drawio-editor/drawio-embed.core";
import { IdefValues } from "@/features/Editor/utilities";
import {
  filesDeleted,
  removeEditedFile,
} from "../editor-api/editor-api.slice";
import { refreshGitInfo } from "../git-api/git-api";
import {
  clearDirtyFileMissingWarning,
  warnDirtyFileMissing,
} from "../editor-api/reload-open-files";
import {
  CANVAS_SUFFIX_OPTIONS,
  CanvasSuffixKind,
  DEFAULT_CANVAS_SUFFIX_KIND,
  getCanvasSuffixOption,
} from "@/lib/canvas/canvas-suffix-options";

/**
 * Filters the project structure based on a list of file suffixes.
 *
 * @param {string[]} sufix - An array of file suffixes to filter by.
 * @returns {ProjectStructure | null} The filtered project structure, or null if the project structure is not loaded.
 */
export const getProjectStructureFiltered = (sufix: string[]) => {
  const projectStructure = store.getState().projectAPI
    .projectStructure as ProjectStructure;
  if (!projectStructure) return null;

  /**
   * Recursively filters the project structure tree.
   *
   * @param {ProjectStructure} node - The current node in the project structure.
   * @returns {ProjectStructure | null} The filtered node, or null if it doesn't match the criteria.
   */
  const filterTree = (node: ProjectStructure): ProjectStructure | null => {
    // Check if the node matches the criteria
    const isMatch = sufix.includes(node.sufix);

    // Recursively filter children
    const filteredChildren = node.children
      ?.map(filterTree)
      .filter((child): child is ProjectStructure => child !== null);

    // Keep the node if it's a match or if it has matching descendants
    if (isMatch || (filteredChildren && filteredChildren.length > 0)) {
      return { ...node, children: filteredChildren };
    }

    return null;
  };

  return filterTree(projectStructure);
};

/**
 * Retrieves a project structure node by its ID.
 *
 * @param {string} id - The ID of the project structure node to retrieve.
 * @returns {ProjectStructure | null} The project structure node, or null if not found.
 */
export const getProjectStructurebyId = (id: string) => {
  const projectStructure = store.getState().projectAPI.projectStructure;
  if (projectStructure) return findProjectStructureById(projectStructure, id);
  return null;
};

/**
 * Creates a new folder within the project.
 *
 * @param {string} relativeFolderPath - The relative path to the new folder within the project.
 * @returns {Promise<void>}
 * @throws {Error} If the project is not properly open.
 */
export const createFolder = async (relativeFolderPath: string) => {
  try {
    const projectPath = store.getState().projectAPI.folderPath;
    if (!projectPath) {
      throw new Error("Can't create folder if Project is not properly open");
    }
    return await window.project.createFolder({
      projectPath,
      relativeFolderPath,
    });
  } catch (error) {
    addErrorMessage((error as Error).message, "error");
    console.error("Error:", (error as Error).message);
  }
};

function getAllLeafIds(node: ProjectStructure): string[] {
  if (node.isLeaf) return [node.id];
  return node.children?.flatMap(getAllLeafIds) ?? [];
}

export const deleteProjectFile = async (id: string) => {
  try {
    const state = store.getState();
    const { folderPath, projectStructure } = state.projectAPI;
    if (!folderPath || !projectStructure) return;

    const node = findProjectStructureById(projectStructure, id);
    if (!node || !node.isLeaf) return;

    if (node.sufix === "mdl") {
      const parentId = id.split("/").slice(0, -1).join("/");
      const parent = findProjectStructureById(projectStructure, parentId);
      const siblingFiles = parent?.children?.filter((c) => c.isLeaf && c.id !== id) ?? [];
      if (siblingFiles.length > 0) {
        addErrorMessage(
          "Delete all model files before deleting the model config.",
          "error"
        );
        return;
      }
    }

    await window.project.deleteFile({ folderPath, filePath: id });
    store.dispatch(removeEditedFile(id));
    store.dispatch(filesDeleted([id]));
    store.dispatch(removeProjectStructure(id));
    update_MAIN_SIDEBAR_TREES();
    refreshGitInfo();
    addOutputMessage(`Deleted: ${node.name}`);
  } catch (error) {
    addErrorMessage((error as Error).message, "error");
  }
};

function getParentModel(
  nodeId: string,
  structure: ProjectStructure
): string | null {
  function walk(
    node: ProjectStructure,
    target: string,
    currentModel: string | null
  ): string | null | undefined {
    // Account for the node itself being a model so that the model folder, and
    // anything inside it, all resolve to the same model id.
    const model = node.isModel ? node.id : currentModel;
    if (node.id === target) return model;
    if (!node.children) return undefined;
    for (const child of node.children) {
      const result = walk(child, target, model);
      if (result !== undefined) return result;
    }
    return undefined;
  }
  const result = walk(structure, nodeId, null);
  return result ?? null;
}

// Markdown and canvas files are documentation, not model objects, so they can
// be moved freely regardless of which model they live in.
function isModelRestricted(node: ProjectStructure): boolean {
  if (!node.isLeaf) return true;
  const sufix = node.sufix.toLowerCase();
  if (CANVAS_SUFFIX_OPTIONS.some((o) => o.extension.toLowerCase() === sufix)) {
    return false;
  }
  return sufix !== "md" && sufix !== "markdown" && sufix !== "sql";
}

// Resolves a target folder id into the id used for structure lookups
// (`lookupId`) and the project-relative base used to build on-disk paths and
// child ids (`basePath`). The project root is never a valid move/paste target,
// so it returns null for it: the Explorer and AI panels' synthetic roots ("") —
// and the real root's absolute-path id — are just display containers, and
// relocating items there would dump them into the bare project folder alongside
// project.yaml. New top-level folders are created there instead.
function resolveTargetFolder(
  targetFolderId: string,
  projectStructure: ProjectStructure
): { lookupId: string; basePath: string } | null {
  if (targetFolderId === "" || targetFolderId === projectStructure.id) {
    return null;
  }
  return { lookupId: targetFolderId, basePath: targetFolderId };
}

// Joins a project-relative folder base with a child basename. The base is ""
// at the project root, where the child id/path is just the basename.
function joinBase(basePath: string, basename: string): string {
  return basePath ? basePath + "/" + basename : basename;
}

// Maps a project-relative parent id onto the id that addProjectStructure looks
// for. They are the same everywhere except at the project root, whose node is
// keyed by its absolute path rather than the empty relative path.
function structureParentId(
  parentFolderID: string,
  projectStructure: ProjectStructure
): string {
  return parentFolderID === PROJECT_ROOT_ID
    ? projectStructure.id
    : parentFolderID;
}

// True when any source is the target folder itself or an ancestor of it —
// relocating/copying a folder into itself or a descendant would recurse.
function isIntoSelfOrDescendant(
  sourceIds: string[],
  targetFolderId: string
): boolean {
  return sourceIds.some(
    (id) => id === targetFolderId || targetFolderId.startsWith(id + "/")
  );
}

// A model is a self-contained unit; nesting one inside another breaks model
// resolution. True when `node` is a model and the target sits inside a model.
function wouldNestModel(
  node: ProjectStructure | null,
  targetModel: string | null
): boolean {
  return !!node?.isModel && targetModel !== null;
}

function validateMove(
  draggedIds: string[],
  targetFolderId: string,
  projectStructure: ProjectStructure
): { valid: true } | { valid: false; error: string } {
  const targetNode = findProjectStructureById(projectStructure, targetFolderId);
  if (!targetNode || targetNode.isLeaf) {
    return { valid: false, error: "Drop target is not a folder." };
  }
  if (isIntoSelfOrDescendant(draggedIds, targetFolderId)) {
    return {
      valid: false,
      error: "Cannot move a folder into itself or one of its descendants.",
    };
  }
  const targetModel = getParentModel(targetFolderId, projectStructure);
  for (const id of draggedIds) {
    const node = findProjectStructureById(projectStructure, id);
    // An id that doesn't resolve is either a panel's synthetic root ("" — the
    // whole project folder) or a stale entry; letting it through would hand the
    // main process an fs.rename of something that isn't a movable project item.
    if (!node) {
      return {
        valid: false,
        error:
          id === PROJECT_ROOT_ID
            ? "Cannot move the project root."
            : `Cannot move "${id}": it no longer exists in the project.`,
      };
    }
    // Markdown / canvas files are exempt from the same-model restriction.
    if (!isModelRestricted(node)) continue;
    // A model can be moved anywhere, but never nested inside another model.
    if (node.isModel) {
      if (wouldNestModel(node, targetModel)) {
        return {
          valid: false,
          error: "Cannot move a model into another model.",
        };
      }
      continue;
    }
    // Object files and non-model folders stay within their parent model.
    const srcModel = getParentModel(id, projectStructure);
    if (srcModel !== targetModel) {
      return {
        valid: false,
        error: "Cannot move files or folders outside their parent model.",
      };
    }
  }
  const targetChildren = targetNode.children ?? [];
  for (const id of draggedIds) {
    const srcBasename = id.split("/").pop() ?? "";
    const collision = targetChildren.some(
      (c) => (c.id.split("/").pop() ?? "") === srcBasename && c.id !== id
    );
    if (collision) {
      return {
        valid: false,
        error: `A file or folder named "${srcBasename}" already exists in the target folder.`,
      };
    }
  }
  return { valid: true };
}

// Returns true when the relocation fully succeeded (or the items were already in
// the target) — a cut-paste relies on this to clear the clipboard only on
// success, so a rejected or failed move leaves the cut selection intact for a
// retry.
export const moveProjectNode = async (
  draggedIds: string[],
  targetFolderId: string
): Promise<boolean> => {
  const state = store.getState();
  const { folderPath, projectStructure } = state.projectAPI;
  if (!folderPath || !projectStructure) return false;

  const resolved = resolveTargetFolder(targetFolderId, projectStructure);
  if (!resolved) {
    addErrorMessage("Cannot move items to the project root.", "error");
    return false;
  }
  const { lookupId, basePath } = resolved;

  const allAlreadyInTarget = draggedIds.every((id) => {
    const parentId = id.split("/").slice(0, -1).join("/");
    return parentId === basePath;
  });
  if (allAlreadyInTarget) return true;

  const validation = validateMove(draggedIds, lookupId, projectStructure);
  if (!validation.valid) {
    addErrorMessage(validation.error, "error");
    return false;
  }

  // Drop descendants whose ancestor is also being moved — moving the ancestor
  // folder already relocates them, and trying to move them again would fail.
  const idsToMove = draggedIds.filter(
    (id) => !draggedIds.some((other) => other !== id && id.startsWith(other + "/"))
  );

  let moved = false;
  let success = false;
  try {
    for (const id of idsToMove) {
      const basename = id.split("/").pop() ?? "";
      const newId = joinBase(basePath, basename);
      await window.project.moveProjectNode({
        folderPath,
        srcPath: id,
        destFolderPath: basePath,
      });
      store.dispatch(updateEditedFileId({ oldId: id, newId }));
      store.dispatch(renameFormId({ oldId: id, newId }));
      store.dispatch(renameFormHistoryId({ oldId: id, newId }));
      moved = true;
    }
    addOutputMessage(
      `Moved ${idsToMove.length} item(s) to ${basePath || "project root"}.`
    );
    success = true;
  } catch (error) {
    addErrorMessage((error as Error).message, "error");
  } finally {
    // Re-sync the tree with the real on-disk state, even after a partial move.
    if (moved) {
      const newProjectStructure =
        await window.project.getProjectStructure(folderPath);
      store.dispatch(setProjectStructure(newProjectStructure));
      update_MAIN_SIDEBAR_TREES();
      refreshGitInfo();
    }
  }
  return success;
};

/**
 * Validates a paste (copy) into a target folder. Unlike validateMove this
 * deliberately allows crossing model boundaries — an object/folder may be copied
 * into any model. It still rejects a few structural impossibilities, and never
 * rejects name collisions: those are resolved by auto-renaming the copy.
 */
function validatePaste(
  sourceIds: string[],
  targetFolderId: string,
  projectStructure: ProjectStructure
): { valid: true } | { valid: false; error: string } {
  const targetNode = findProjectStructureById(projectStructure, targetFolderId);
  if (!targetNode || targetNode.isLeaf) {
    return { valid: false, error: "Paste target is not a folder." };
  }
  if (isIntoSelfOrDescendant(sourceIds, targetFolderId)) {
    return {
      valid: false,
      error: "Cannot paste a folder into itself or one of its descendants.",
    };
  }
  // A model is a self-contained unit; nesting one inside another breaks model
  // resolution, so keep that invariant even though cross-model copy is allowed.
  // This covers both a model folder and a lone model-definition (.mdl) file — a
  // second .mdl inside a model would make its plugin/model resolution ambiguous.
  const targetModel = getParentModel(targetFolderId, projectStructure);
  if (targetModel !== null) {
    for (const id of sourceIds) {
      const node = findProjectStructureById(projectStructure, id);
      if (wouldNestModel(node, targetModel)) {
        return {
          valid: false,
          error: "Cannot paste a model into another model.",
        };
      }
      if (node?.isLeaf && node.sufix.toLowerCase().trim() === "mdl") {
        return {
          valid: false,
          error: "Cannot paste a model definition file into an existing model.",
        };
      }
    }
  }
  return { valid: true };
}

/**
 * Copies one or more nodes into a target folder, auto-renaming on name
 * collisions ("X" → "X copy" → "X copy 2"). Mirrors moveProjectNode's flow but
 * leaves the sources in place and needs no editor/form id remapping (copies are
 * new files, not open in the editor).
 */
// A copy keeps the clipboard, so a second paste fired before the tree refresh
// completes would compute names against a stale structure and collide on disk.
// This guards against that by ignoring re-entrant calls until the first settles.
let copyInProgress = false;

export const copyProjectNodes = async (
  sourceIds: string[],
  targetFolderId: string
) => {
  if (copyInProgress) return;
  const state = store.getState();
  const { folderPath, projectStructure } = state.projectAPI;
  if (!folderPath || !projectStructure) return;

  // The project root (a panel's synthetic root "" or the absolute-path real
  // root) is not a valid paste target — it would scatter copies into the bare
  // project folder. Paste onto a concrete folder.
  const resolved = resolveTargetFolder(targetFolderId, projectStructure);
  if (!resolved) {
    addErrorMessage("Cannot paste items to the project root.", "error");
    return;
  }
  const { lookupId, basePath } = resolved;

  const validation = validatePaste(sourceIds, lookupId, projectStructure);
  if (!validation.valid) {
    addErrorMessage(validation.error, "error");
    return;
  }

  // Drop descendants whose ancestor is also being copied — copying the ancestor
  // folder already includes them.
  const idsToCopy = sourceIds.filter(
    (id) => !sourceIds.some((other) => other !== id && id.startsWith(other + "/"))
  );

  const targetNode = findProjectStructureById(projectStructure, lookupId);
  const taken = new Set(
    (targetNode?.children ?? []).map((c) => c.id.split("/").pop() as string)
  );

  copyInProgress = true;
  let copiedCount = 0;
  try {
    for (const id of idsToCopy) {
      const srcNode = findProjectStructureById(projectStructure, id);
      if (!srcNode) continue;
      const srcBasename = id.split("/").pop() ?? "";
      const { basename } = uniqueCopyName(srcBasename, !srcNode.isLeaf, taken);
      taken.add(basename);
      const destPath = joinBase(basePath, basename);
      await window.project.copyProjectNode({
        folderPath,
        srcPath: id,
        destPath,
      });
      copiedCount++;
    }
    addOutputMessage(
      `Copied ${copiedCount} item(s) to ${basePath || "project root"}.`
    );
  } catch (error) {
    addErrorMessage((error as Error).message, "error");
  } finally {
    copyInProgress = false;
    // Re-sync the tree with the real on-disk state, even after a partial copy.
    if (copiedCount > 0) {
      const newProjectStructure =
        await window.project.getProjectStructure(folderPath);
      store.dispatch(setProjectStructure(newProjectStructure));
      update_MAIN_SIDEBAR_TREES();
      refreshGitInfo();
    }
  }
};

/**
 * Renames a file, folder, or model in place. The user edits only the stem; the
 * type suffix + extension is preserved so plugin/product resolution stays
 * intact. Config files (`*.mdl.yaml`) are not renameable.
 */
export const renameProjectNode = async (id: string, newStem: string) => {
  try {
    const trimmed = newStem.trim();
    if (!trimmed) {
      addErrorMessage("Name cannot be empty.", "error");
      return;
    }

    const state = store.getState();
    const { folderPath, projectStructure } = state.projectAPI;
    if (!folderPath || !projectStructure) return;

    const node = findProjectStructureById(projectStructure, id);
    if (!node) return;

    if (node.sufix === "mdl") {
      addErrorMessage("Config files cannot be renamed.", "error");
      return;
    }

    const basename = id.split("/").pop() ?? "";
    const { suffix } = splitName(basename, !node.isLeaf);
    const { basename: newBasename, displayName: newName } = composeRenamed(
      trimmed,
      suffix
    );

    const parentId = id.split("/").slice(0, -1).join("/");
    const newId = parentId ? parentId + "/" + newBasename : newBasename;
    if (newId === id) return; // unchanged

    // Reject a name that already exists in the same folder.
    const parent = parentId
      ? findProjectStructureById(projectStructure, parentId)
      : projectStructure;
    const collision = parent?.children?.some(
      (c) => c.id !== id && (c.id.split("/").pop() ?? "") === newBasename
    );
    if (collision) {
      addErrorMessage(
        `A file or folder named "${newBasename}" already exists in this folder.`,
        "error"
      );
      return;
    }

    // A leaf created this session but never saved exists only in memory, so
    // there is nothing on disk to rename.
    const isNewUnsaved =
      node.isLeaf &&
      state.editorAPI.editors.some((editor) =>
        editor.editedFiles.some((f) => f.id === id && f.isNew)
      );

    if (!isNewUnsaved) {
      await window.project.renameProjectNode({
        folderPath,
        srcPath: id,
        newName: newBasename,
      });
    }

    store.dispatch(updateEditedFileId({ oldId: id, newId, newName }));
    store.dispatch(renameFormId({ oldId: id, newId }));
    store.dispatch(renameFormHistoryId({ oldId: id, newId }));
    store.dispatch(renameProjectStructure({ oldId: id, newId, newName }));
    update_MAIN_SIDEBAR_TREES();
    if (!isNewUnsaved) {
      refreshGitInfo();
    }
    addOutputMessage(`Renamed to ${newName}`);
  } catch (error) {
    addErrorMessage((error as Error).message, "error");
  }
};

export const deleteProjectFolder = async (id: string) => {
  try {
    const state = store.getState();
    const { folderPath, projectStructure } = state.projectAPI;
    if (!folderPath || !projectStructure) return;

    const node = findProjectStructureById(projectStructure, id);
    if (!node || node.isLeaf) return;

    const leafIds = getAllLeafIds(node);
    await window.project.deleteFolder({ folderPath, folderRelativePath: id });
    leafIds.forEach((leafId) => store.dispatch(removeEditedFile(leafId)));
    store.dispatch(filesDeleted(leafIds));
    store.dispatch(removeProjectStructure(id));
    update_MAIN_SIDEBAR_TREES();
    refreshGitInfo();
    addOutputMessage(`Deleted: ${node.name}`);
  } catch (error) {
    addErrorMessage((error as Error).message, "error");
  }
};

// Drops ids that are descendants of another id in the same set — deleting the
// ancestor folder already removes them, so acting on both would be redundant
// (and the descendant may no longer exist by the time its turn comes).
function dedupeNestedIds(ids: string[]): string[] {
  return ids.filter(
    (id) => !ids.some((other) => other !== id && id.startsWith(other + "/"))
  );
}

// Blocks a batch that would orphan a model's data files by deleting its .mdl
// config while leaving siblings behind — same rule deleteProjectFile enforces
// for a single file, generalized to "are the siblings also in this batch".
function validateDeletion(
  ids: string[],
  projectStructure: ProjectStructure
): { valid: true } | { valid: false; error: string } {
  const idSet = new Set(ids);
  for (const id of ids) {
    const node = findProjectStructureById(projectStructure, id);
    if (!node || !node.isLeaf || node.sufix !== "mdl") continue;
    const parentId = id.split("/").slice(0, -1).join("/");
    const parent = findProjectStructureById(projectStructure, parentId);
    const orphanedSiblings = (parent?.children ?? []).filter(
      (c) => c.isLeaf && c.id !== id && !idSet.has(c.id)
    );
    if (orphanedSiblings.length > 0) {
      return {
        valid: false,
        error: "Delete all model files before deleting the model config.",
      };
    }
  }
  return { valid: true };
}

/**
 * Deletes a batch of files/folders as a single confirmed operation (used by
 * both the single-item and multi-select delete flows). All-or-nothing: the
 * whole batch is validated before anything is deleted, so a single invalid
 * target (an orphaned model config) aborts the entire batch instead of
 * partially deleting it.
 */
export const deleteProjectNodes = async (ids: string[]) => {
  const state = store.getState();
  const { projectStructure } = state.projectAPI;
  if (!projectStructure || ids.length === 0) return;

  const targets = dedupeNestedIds(ids);
  const validation = validateDeletion(targets, projectStructure);
  if (!validation.valid) {
    addErrorMessage(validation.error, "error");
    return;
  }

  // .mdl config files delete last, after their sibling data files are gone —
  // deleteProjectFile re-checks its own orphan guard against live state, so
  // deleting a model's data files first lets its config delete cleanly after.
  const isMdlLeaf = (id: string) => {
    const node = findProjectStructureById(projectStructure, id);
    return !!node?.isLeaf && node.sufix === "mdl";
  };
  const mdlTargets = targets.filter(isMdlLeaf);
  const otherTargets = targets.filter((id) => !isMdlLeaf(id));

  for (const id of otherTargets) {
    const node = findProjectStructureById(projectStructure, id);
    if (!node) continue;
    if (node.isLeaf) await deleteProjectFile(id);
    else await deleteProjectFolder(id);
  }
  for (const id of mdlTargets) {
    await deleteProjectFile(id);
  }
};

/**
 * Creates a new folder within a specified parent folder.
 * @param name - The name of the folder to create
 * @param parentFolderID - The ID of the parent folder where the new folder will be created
 * @returns Promise that resolves when the folder is successfully created
 */
export const createFolderInParent = async (
  name: string,
  parentFolderID: string
) => {
  try {
    // Input validation. The empty parent id is the project root — a valid
    // target, where the new folder becomes a top-level model folder.
    if (!name?.trim()) {
      throw new Error("Folder name cannot be empty");
    }

    // Get current state
    const state = store.getState();
    const { projectStructure, plugins } = state.projectAPI;

    if (!projectStructure || !plugins) {
      throw new Error("Project structure or plugins not initialized");
    }

    const nameError = validateNewChildName(
      name,
      parentFolderID,
      projectStructure as ProjectStructure
    );
    if (nameError) {
      throw new Error(nameError);
    }

    const plugin = getPluginforFileID(
      parentFolderID as string,
      projectStructure as ProjectStructure,
      plugins
    );

    const uuid = plugin?.uuid as string;

    const newRelativePath = joinBase(parentFolderID, name);
    await createFolder(newRelativePath);

    const folderProjectStructure: ProjectStructure = {
      id: newRelativePath,
      isOpen: true,
      name,
      isFolder: true,
      isLeaf: false,
      sufix: "",
      plugin_uuid: uuid,
      children: [],
    };

    store.dispatch(
      addProjectStructure({
        path: structureParentId(parentFolderID, projectStructure),
        projectStructure: folderProjectStructure,
      })
    );

    update_MAIN_SIDEBAR_TREES();
    refreshGitInfo();
  } catch (error) {
    console.error("Failed to create folder:", error);
    addErrorMessage((error as Error).message, "error");
  }
};

/**
 * Per-type differences between the createXFileInParent flows; everything else
 * (validation, plugin resolution, structure node, in-memory edited file) is
 * shared by createFileInParent.
 */
interface CreateFileSpec {
  /** Label used in the console error message, e.g. "markdown file". */
  label: string;
  /** Tree-node sufix and createEditedFile extension. */
  extension: string;
  /** Full on-disk filename built from the user-entered stem. */
  fileName: (name: string) => string;
  /** Display name for the tree node / editor tab; defaults to the stem. */
  displayName?: (name: string) => string;
  /** Seed content; receives the owning plugin (if any) for plugin-aware seeds. */
  initialContent: (name: string, plugin: Plugin | null | undefined) => string;
}

const createFileInParent = async (
  name: string,
  parentFolderID: string,
  spec: CreateFileSpec
) => {
  try {
    if (!name?.trim()) {
      throw new Error("File name cannot be empty");
    }
    if (!parentFolderID?.trim()) {
      throw new Error("Parent folder ID cannot be empty");
    }

    const state = store.getState();
    const projectPath = state.projectAPI.folderPath;
    if (!projectPath) {
      throw new Error("Project is not properly open");
    }

    const { projectStructure, plugins } = state.projectAPI;
    const plugin =
      projectStructure && plugins
        ? getPluginforFileID(
            parentFolderID,
            projectStructure as ProjectStructure,
            plugins
          )
        : null;

    const fileName = spec.fileName(name);
    const newRelativePath = `${parentFolderID}/${fileName}`;
    const displayName = spec.displayName ? spec.displayName(name) : name;
    const initialContent = spec.initialContent(name, plugin);

    const fileProjectStructure: ProjectStructure = {
      id: newRelativePath,
      isOpen: false,
      name: displayName,
      isFolder: false,
      isLeaf: true,
      sufix: spec.extension,
      plugin_uuid: plugin?.uuid ?? null,
    };

    store.dispatch(
      addProjectStructure({
        path: parentFolderID,
        projectStructure: fileProjectStructure,
      })
    );

    // Open the file in-memory (dirty, not yet on disk) instead of writing it
    // immediately; closing before the first save discards it.
    const editedFile = createEditedFile(
      newRelativePath,
      displayName,
      initialContent,
      plugin?.uuid ?? "",
      spec.extension
    );
    store.dispatch(addEditedFile({ ...editedFile, isDirty: true, isNew: true }));

    update_MAIN_SIDEBAR_TREES();
  } catch (error) {
    console.error(`Failed to create ${spec.label}:`, error);
    addErrorMessage((error as Error).message, "error");
  }
};

/**
 * Creates a new markdown file within a specified parent folder.
 * @param name - The name of the markdown file (without .md extension)
 * @param parentFolderID - The ID of the parent folder where the new file will be created
 * @returns Promise that resolves when the file is successfully created
 */
export const createMarkdownFileInParent = async (
  name: string,
  parentFolderID: string
) =>
  createFileInParent(name, parentFolderID, {
    label: "markdown file",
    extension: "md",
    fileName: (n) => `${n}.md`,
    initialContent: (n) => `# ${n}\n`,
  });

/**
 * Creates a new SQL file within a specified parent folder.
 * @param name - The name of the SQL file (without .sql extension)
 * @param parentFolderID - The ID of the parent folder where the new file will be created
 * @returns Promise that resolves when the file is successfully created
 */
export const createSqlFileInParent = async (
  name: string,
  parentFolderID: string
) =>
  createFileInParent(name, parentFolderID, {
    label: "SQL file",
    extension: "sql",
    fileName: (n) => `${n}.sql`,
    initialContent: (n) => `-- ${n}\n`,
  });

const CANVAS_INITIAL_CONTENT = `flowchart LR
    A[Start] --> B{Decision}
    B -->|Yes| C[Done]
    B -->|No| D[Retry]
    D --> A
`;

export const createCanvasFileInParent = async (
  name: string,
  parentFolderID: string,
  suffixKind: CanvasSuffixKind = DEFAULT_CANVAS_SUFFIX_KIND
) => {
  const option = getCanvasSuffixOption(suffixKind);
  return createFileInParent(name, parentFolderID, {
    label: "canvas file",
    extension: option.extension,
    fileName: option.fileName,
    // name stored without last extension, matching how the electron scanner reads it
    displayName: option.displayName,
    // When the canvas is created inside a model whose plugin declares a default
    // Mermaid diagram type, seed the file with that keyword; otherwise fall back
    // to the generic flowchart placeholder.
    initialContent: (_n, plugin) =>
      plugin?.default_canvas_type
        ? `${plugin.default_canvas_type}\n`
        : CANVAS_INITIAL_CONTENT,
  });
};

/**
 * Creates a new drawio diagram file within a specified parent folder. The file
 * opens in the DRAWIO editor mode (see drawio-editor/) seeded with an empty
 * diagram; like every created file it stays in-memory until the first save.
 */
export const createDrawioFileInParent = async (
  name: string,
  parentFolderID: string
) =>
  createFileInParent(name, parentFolderID, {
    label: "drawio diagram",
    extension: "drawio",
    fileName: (n) => `${n}.drawio`,
    initialContent: () => DRAWIO_EMPTY_DIAGRAM,
  });

const DBML_INITIAL_CONTENT = `Table users {
  id int [pk, increment]
  name varchar(100)
  email varchar(255) [unique]
}
`;

/**
 * Creates a new DBML schema file within a specified parent folder. The file
 * opens in the DBML editor mode (see dbml-editor/), seeded with a starter
 * table so the diagram isn't empty on first open.
 */
export const createDbmlFileInParent = async (
  name: string,
  parentFolderID: string
) =>
  createFileInParent(name, parentFolderID, {
    label: "DBML schema file",
    extension: "dbml",
    fileName: (n) => `${n}.dbml`,
    initialContent: () => DBML_INITIAL_CONTENT,
  });

/**
 * Creates a new model within a specified parent folder, including the folder structure and configuration file.
 * @param name - The name of the model to create
 * @param uuid - The plugin UUID associated with the model
 * @param parentFolderID - The ID of the parent folder where the new model will be created
 * @returns Promise that resolves when the model is successfully created
 */
export const createModelInParent = async (
  name: string,
  uuid: string,
  parentFolderID: string
) => {
  try {
    // Input validation
    if (!name?.trim()) {
      throw new Error("Model name cannot be empty");
    }
    if (!uuid?.trim()) {
      throw new Error("Plugin UUID cannot be empty");
    }

    const projectStructure = store.getState().projectAPI.projectStructure;
    if (!projectStructure) {
      throw new Error("Project structure not initialized");
    }

    const nameError = validateNewChildName(name, parentFolderID, projectStructure);
    if (nameError) {
      throw new Error(nameError);
    }

    // prepare folder — an empty parent id creates the model at the project root
    const newRelativePath = joinBase(parentFolderID, name);
    await createFolder(newRelativePath);

    const folderProjectStructure: ProjectStructure = {
      id: newRelativePath,
      isOpen: true,
      name,
      isFolder: true,
      isLeaf: false,
      sufix: "",
      plugin_uuid: uuid,
      children: [],
    };

    store.dispatch(
      addProjectStructure({
        path: structureParentId(parentFolderID, projectStructure),
        projectStructure: folderProjectStructure,
      })
    );

    // prepare config.mdl.yaml
    const newId = `${newRelativePath}/config.mdl.yaml`;
    const fileName = `config.mdl.yaml`;
    const data: IdefValues = { general: { Name: name, plugin_uuid: uuid } };
    const initialContent = yaml.stringify(data);
    const extension = "mdl";

    const editedFile = createEditedFile(
      newId,
      fileName,
      initialContent,
      uuid,
      extension
    );

    const fileProjectStructure: ProjectStructure = {
      id: newId,
      isOpen: false,
      name: fileName,
      isFolder: false,
      isLeaf: true,
      sufix: extension,
      plugin_uuid: uuid,
    };

    store.dispatch(
      addProjectStructure({
        path: folderProjectStructure.id,
        projectStructure: fileProjectStructure,
      })
    );
    store.dispatch(addEditedFile(editedFile));
    store.dispatch(updateFormData({ [newId]: data }));
    await saveEditedFile(newId);

    update_MAIN_SIDEBAR_TREES();
    refreshGitInfo();
  } catch (error) {
    console.error("Failed to create model:", error);
    addErrorMessage((error as Error).message, "error");
  }
};

/**
 * Closes or flags open editor tabs whose file no longer exists in the
 * refreshed project structure (removed externally). A clean tab is force-
 * closed silently, same as the tree pruning a deleted node; a dirty tab is
 * left open with a warning since force-closing it would discard unsaved
 * work — saving it back will simply recreate the file on disk. Files created
 * this session and never saved (`isNew`) have no disk counterpart by design
 * and are skipped.
 */
function reconcileOpenFilesAfterRefresh(newProjectStructure: ProjectStructure) {
  const editors = store.getState().editorAPI.editors;
  for (const editor of editors) {
    for (const file of editor.editedFiles) {
      if (file.isNew) continue;
      if (findProjectStructureById(newProjectStructure, file.id)) {
        clearDirtyFileMissingWarning(file.id);
        continue;
      }
      if (file.isDirty) {
        // Deduplicated with the open-file reload, which usually runs just
        // before this refresh (pull / switch / discard) and reports the same.
        warnDirtyFileMissing(file.id, file.name);
      } else {
        closeFile(file.id);
      }
    }
  }
}

/**
 * Re-reads the project structure and plugins from disk and refreshes every
 * sidebar tree (Explorer, AI, Plugins) plus git status, so external changes
 * (made outside the app — another editor, git checkout/pull, etc.) show up
 * without reopening the project. Open editor tabs are reconciled against the
 * new structure (see reconcileOpenFilesAfterRefresh); their content is
 * otherwise untouched.
 */
export const refreshProjectStructure = async () => {
  const folderPath = store.getState().projectAPI.folderPath;
  if (!folderPath) return;

  try {
    const [newProjectStructure, newPlugins] = await Promise.all([
      window.project.getProjectStructure(folderPath),
      window.project.getPlugins(folderPath),
    ]);
    store.dispatch(setProjectStructure(newProjectStructure));
    store.dispatch(replacePlugins(newPlugins));
    update_MAIN_SIDEBAR_TREES();
    update_MAIN_SIDEBAR_PLUGINS_TREE();
    reconcileOpenFilesAfterRefresh(newProjectStructure);
    refreshGitInfo();
    addOutputMessage("Project refreshed.");
  } catch (error) {
    addErrorMessage((error as Error).message, "error");
  }
};
