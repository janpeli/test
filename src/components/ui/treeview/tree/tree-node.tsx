import { NodeController } from "./controllers/node-controller";
import {
  GIT_STATUS_LABEL,
  GIT_STATUS_TEXT_CLASS,
} from "./git-decorations.core";
import {
  Folder,
  FolderClosed,
  File,
  ChevronDown,
  ChevronRight,
} from "lucide-react";

interface TreeNodeProps {
  node: NodeController;
}

function TreeNode({ node }: TreeNodeProps) {
  //console.log(`node is rendering: ${node.data.name} : ${node.renders} `);
  const nodeIcon = node.tree.getNodeIcon?.(node);
  const Icon = () =>
    nodeIcon != null ? (
      <>{nodeIcon}</>
    ) : node.data.isLeaf ? (
      <File className="w-4 h-4 text-icon-faint pointer-events-none" />
    ) : node.isOpen ? (
      <Folder className="w-4 h-4 text-icon-faint pointer-events-none" />
    ) : (
      <FolderClosed className="w-4 h-4 text-icon-faint pointer-events-none" />
    );
  const gitStatus = node.gitStatus;
  const gitDirty = node.hasGitChanges;
  return (
    // h-6 = 24px — must match TREE_ROW_HEIGHT in tree-container.tsx
    <div className="flex flex-row items-center gap-1.5 h-6 min-w-0 pr-2">
      {!node.data.isLeaf ? (
        node.isOpen ? (
          <ChevronDown className="w-4 h-4 shrink-0 text-faint pointer-events-none" />
        ) : (
          <ChevronRight className="w-4 h-4 shrink-0 text-faint pointer-events-none" />
        )
      ) : (
        <div className="w-4 h-4 shrink-0" />
      )}
      <span className="flex shrink-0 items-center">
        <Icon />
      </span>
      <span
        className={`truncate ${
          gitStatus
            ? GIT_STATUS_TEXT_CLASS[gitStatus]
            : !node.data.isLeaf && !node.isSelected
              ? "text-faint"
              : ""
        }`}
        data-git-status={gitStatus}
        title={gitStatus ? `Git: ${GIT_STATUS_LABEL[gitStatus]}` : undefined}
      >
        {node.data.name}
      </span>
      {gitDirty && (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500 dark:bg-amber-400"
          data-git-dirty-folder="true"
          title="Contains uncommitted changes"
        />
      )}
    </div>
  );
}

export default TreeNode;
