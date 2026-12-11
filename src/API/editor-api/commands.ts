import { Commands } from "..";
import {
  openCreateCanvasModal,
  openCreateDrawioModal,
  openCreateDbmlModal,
  openCreateFolderModal,
  openCreateMarkdownModal,
  openCreateSqlModal,
  openCreateModelModal,
  openCreateObjectModal,
  openDeleteModal,
  openRenameModal,
} from "../GUI-api/modal-api";
import { openFileById, openFileByIdInOtherView } from "./editor-api";
import { createCompareCommands } from "./compare-api";
import { store } from "@/app/store";
import { selectProjectPath } from "../project-api/project-api.selectors";
import {
  REVEAL_LABEL,
  revealInFileManager,
} from "../project-api/reveal-in-file-manager";
import { toAbsolutePath } from "@/features/Editor/tab-area/tab-context.core";

/**
 * Reveal in the OS file manager plus "Copy Path"/"Copy Relative Path" for a tree
 * node. Relative path is omitted
 * for the synthetic root (empty id) since it has no relative path of its own;
 * absolute path still resolves there to the project folder itself.
 */
export function createPathCommands(id: string): Commands {
  const folderPath = selectProjectPath(store.getState());
  const commands: Commands = [];
  if (folderPath) {
    commands.push({
      displayName: REVEAL_LABEL,
      description: "Show in the OS file manager",
      category: "Path",
      action: () => revealInFileManager(id),
    });
    commands.push({
      displayName: "Copy Path",
      description: "Copy absolute file path",
      category: "Path",
      action: async () =>
        navigator.clipboard.writeText(toAbsolutePath(folderPath, id)),
    });
  }
  if (id) {
    commands.push({
      displayName: "Copy Relative Path",
      description: "Copy project-relative file path",
      category: "Path",
      action: async () => navigator.clipboard.writeText(id),
    });
  }
  return commands;
}

/**
 * Context menu for the Explorer's synthetic project-root container. Only what
 * makes sense at the top level: new model folders and models. File commands are
 * deliberately absent — a loose object or markdown file at the project root
 * would sit outside every model folder.
 */
export function createRootContextCommands(id: string): Commands {
  return [
    ...createPathCommands(id),
    {
      displayName: "Folder",
      description: "Create folder",
      category: "Create",
      action: () => openCreateFolderModal(id),
    },
    {
      displayName: "Model",
      description: "Create model",
      category: "Create",
      action: () => openCreateModelModal(id),
    },
  ];
}

export function createNodeContextCommands(
  id: string,
  deleteIds: string[] = [id]
): Commands {
  const comands: Commands = [
    {
      displayName: "Open",
      description: "Open file in editor",
      category: "Open",
      action: () => openFileById(id),
    },
    {
      displayName: "Open In Other View",
      description: "Open file in editor",
      category: "Open",
      action: () => openFileByIdInOtherView(id),
    },
    ...createCompareCommands(id),
    ...createPathCommands(id),
    {
      displayName: "Object",
      description: "Create object",
      category: "Create",
      action: () => openCreateObjectModal(id),
    },
    {
      displayName: "Folder",
      description: "Create folder",
      category: "Create",
      action: () => openCreateFolderModal(id),
    },
    {
      displayName: "Model",
      description: "Create model",
      category: "Create",
      action: () => openCreateModelModal(id),
    },
    {
      displayName: "Markdown",
      description: "Create markdown file",
      category: "Create",
      action: () => openCreateMarkdownModal(id),
    },
    {
      displayName: "Canvas",
      description: "Create Mermaid canvas file",
      category: "Create",
      action: () => openCreateCanvasModal(id),
    },
    {
      displayName: "Drawio diagram",
      description: "Create drawio diagram file",
      category: "Create",
      action: () => openCreateDrawioModal(id),
    },
    {
      displayName: "DBML schema",
      description: "Create DBML schema file",
      category: "Create",
      action: () => openCreateDbmlModal(id),
    },
    {
      displayName: "SQL",
      description: "Create SQL file",
      category: "Create",
      action: () => openCreateSqlModal(id),
    },
    {
      displayName: "Rename",
      description: "Rename this file",
      category: "Danger",
      action: () => openRenameModal(id),
    },
    {
      displayName: "Delete",
      description: "Delete this file",
      category: "Danger",
      action: () => openDeleteModal(deleteIds),
    },
  ];
  return comands;
}

export function createFolderContextCommands(
  id: string,
  deleteIds: string[] = [id]
): Commands {
  const comands: Commands = [
    ...createPathCommands(id),
    {
      displayName: "Object",
      description: "Create object",
      category: "Create",
      action: () => openCreateObjectModal(id),
    },
    {
      displayName: "Folder",
      description: "Create folder",
      category: "Create",
      action: () => openCreateFolderModal(id),
    },
    {
      displayName: "Model",
      description: "Create model",
      category: "Create",
      action: () => openCreateModelModal(id),
    },
    {
      displayName: "Markdown",
      description: "Create markdown file",
      category: "Create",
      action: () => openCreateMarkdownModal(id),
    },
    {
      displayName: "Canvas",
      description: "Create Mermaid canvas file",
      category: "Create",
      action: () => openCreateCanvasModal(id),
    },
    {
      displayName: "Drawio diagram",
      description: "Create drawio diagram file",
      category: "Create",
      action: () => openCreateDrawioModal(id),
    },
    {
      displayName: "DBML schema",
      description: "Create DBML schema file",
      category: "Create",
      action: () => openCreateDbmlModal(id),
    },
    {
      displayName: "SQL",
      description: "Create SQL file",
      category: "Create",
      action: () => openCreateSqlModal(id),
    },
    {
      displayName: "Rename",
      description: "Rename this folder",
      category: "Danger",
      action: () => openRenameModal(id),
    },
    {
      displayName: "Delete",
      description: "Delete this folder",
      category: "Danger",
      action: () => openDeleteModal(deleteIds),
    },
  ];
  return comands;
}
