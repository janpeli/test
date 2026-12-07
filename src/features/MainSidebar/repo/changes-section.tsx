import { useEffect, useState } from "react";
import { useAppSelector } from "@/hooks/hooks";
import {
  discardFiles,
  stageFiles,
  unstageFiles,
} from "@/API/git-api/git-write-api";
import { openFileById, openFileHistory } from "@/API/editor-api/editor-api";
import { addErrorMessage } from "@/API/GUI-api/status-panel-api";
import {
  groupResultsByFolder,
  resultName,
} from "@/API/search-api/search-grouping.core";
import { FileIcon } from "@/lib/file-icon";
import { extensionOf } from "@/lib/icon-meta.core";
import type { IconMeta } from "@/lib/icon-meta.core";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderClosed,
  Check,
  GitCompare,
  Minus,
  Plus,
  Undo2,
} from "lucide-react";
import type { GitInfo, Plugin } from "electron/src/project";
import { SectionTitle } from "./section-title";
import { hasConflictMarkers } from "@/API/editor-api/conflict-markers.core";
import {
  actionPaths,
  groupActionsFor,
  rowActionsFor,
  withRenameSources,
} from "./changes-actions.core";
import type { ChangeGroupKey, RowAction } from "./changes-actions.core";
import { DiscardDialog } from "./changes-discard-dialog";
import type { DiscardRequest } from "./changes-discard-dialog";
import { CommitBox } from "./commit-box";
import { useGitSyncState } from "@/API/git-api/git-sync-api";

/** Shared action plumbing threaded through the group/folder/row components. */
interface ActionCtx {
  busy: boolean;
  onAction: (action: RowAction, paths: string[]) => void;
  /** Paths an action would change (stage/discard filtered — see
   * `actionPaths`); empty → the action is not offered. */
  pathsFor: (action: RowAction, paths: readonly string[]) => string[];
  /** Bumped on every git-info refresh, so disk-based checks re-run. */
  info: GitInfo;
}

const ACTION_META: Record<
  RowAction,
  { icon: typeof Plus; label: string; groupLabel: string }
> = {
  stage: { icon: Plus, label: "Stage", groupLabel: "Stage all" },
  unstage: { icon: Minus, label: "Unstage", groupLabel: "Unstage all" },
  discard: { icon: Undo2, label: "Discard", groupLabel: "Discard all" },
  resolve: { icon: Check, label: "Mark resolved", groupLabel: "Mark resolved" },
};

const ACTION_BTN =
  "h-5 w-5 flex items-center justify-center rounded text-faint hover:text-foreground hover:bg-sidebar-accent disabled:opacity-40 disabled:pointer-events-none";

function ActionButton({
  action,
  group,
  target,
  paths,
  ctx,
  disabled,
  disabledTitle,
}: {
  action: RowAction;
  group?: boolean;
  target: string;
  paths: string[];
  ctx: ActionCtx;
  disabled?: boolean;
  disabledTitle?: string;
}) {
  const meta = ACTION_META[action];
  const Icon = meta.icon;
  const label = group ? meta.groupLabel : meta.label;
  return (
    <button
      type="button"
      title={disabled && disabledTitle ? disabledTitle : label}
      aria-label={`${label} ${target}`}
      disabled={ctx.busy || disabled}
      onClick={() => ctx.onAction(action, paths)}
      className={ACTION_BTN}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}

/** "Mark resolved" for a conflicted file: disabled while conflict markers
 * remain, checking the live editor content if the file is open, else disk.
 * Also disabled while the open file has unsaved edits: staging takes the file
 * on disk, which would still contain the markers. */
function ResolveButton({ id, ctx }: { id: string; ctx: ActionCtx }) {
  const openContent = useAppSelector((state) => {
    for (const ed of state.editorAPI.editors) {
      const f = ed.editedFiles.find((e) => e.id === id);
      if (f) return f.content;
    }
    return undefined;
  });
  const openDirty = useAppSelector((state) => {
    for (const ed of state.editorAPI.editors) {
      const f = ed.editedFiles.find((e) => e.id === id);
      if (f) return f.isDirty === true;
    }
    return false;
  });
  const folder = useAppSelector((state) => state.projectAPI.folderPath);
  const [diskMarkers, setDiskMarkers] = useState(true);
  useEffect(() => {
    if (openContent !== undefined || !folder) return;
    let cancelled = false;
    window.project
      .getFileContent({ filePath: id, folderPath: folder })
      .then(({ content }) => {
        if (!cancelled) setDiskMarkers(hasConflictMarkers(content));
      })
      .catch((err: unknown) => {
        // A modify/delete conflict may leave the file absent: nothing to
        // resolve in it, and "Mark resolved" then stages the deletion.
        // Any other read failure keeps the button disabled.
        const missing = /ENOENT/.test(String((err as Error)?.message ?? err));
        if (!cancelled) setDiskMarkers(!missing);
      });
    return () => {
      cancelled = true;
    };
    // ctx.info: re-check after every git refresh (e.g. resolved in another tool).
  }, [id, folder, openContent, ctx.info]);
  const markers =
    openContent !== undefined ? hasConflictMarkers(openContent) : diskMarkers;
  return (
    <ActionButton
      action="resolve"
      target={id}
      paths={[id]}
      ctx={ctx}
      disabled={markers || openDirty}
      disabledTitle={
        markers
          ? "Resolve the conflict markers first"
          : "Save the file first — staging uses the saved file"
      }
    />
  );
}

const STATUS_GROUPS: {
  key: keyof GitInfo;
  label: string;
  // Deleted files no longer exist on disk, so their rows are display-only.
  clickable: boolean;
}[] = [
  { key: "conflicted", label: "Conflicted", clickable: true },
  { key: "staged", label: "Staged", clickable: true },
  { key: "modified", label: "Modified", clickable: true },
  { key: "deleted", label: "Deleted", clickable: false },
  { key: "not_added", label: "Untracked", clickable: true },
];

/** Opens a changed file; changes reflect the live repo, so the file may be
 * missing from the loaded structure or gone by click time — surface that
 * instead of an unhandled rejection. */
const openChangedFile = (id: string) => {
  openFileById(id).catch((error) => {
    addErrorMessage(
      `Failed to open ${id}: ${(error as Error).message}`,
      "error",
    );
  });
};

// Search-panel-style row (see ResultRow in main-sidebar-search.tsx): file icon
// + filename, nested under its folder header. Deleted files render as an inert
// row with the name struck through.
function ChangedFileRow({
  id,
  group,
  ctx,
  clickable,
  iconMeta,
  displayNames,
  plugins,
}: {
  id: string;
  group: ChangeGroupKey;
  ctx: ActionCtx;
  clickable: boolean;
  iconMeta: Map<string, IconMeta>;
  displayNames: Map<string, string>;
  plugins: Plugin[];
}) {
  const name = resultName(id);
  const displayName = displayNames.get(id);
  const meta = iconMeta.get(id);
  const content = (
    <>
      <span className="flex shrink-0 items-center">
        <FileIcon
          name={name}
          sufix={meta?.sufix ?? extensionOf(name)}
          plugin_uuid={meta?.plugin_uuid ?? null}
          plugins={plugins}
        />
      </span>
      <span className={"truncate flex-1" + (clickable ? "" : " line-through")}>
        {displayName ?? name}
        {displayName && (
          <span className="ml-1.5 text-xs text-faint" data-repo-file-name>
            {name}
          </span>
        )}
      </span>
    </>
  );
  // pl-12 nests the file one step past the folder header (pl-4 + chevron/icon).
  const rowClass = "w-full flex items-center gap-1.5 h-6 min-w-0 pl-12 pr-2";
  const actions = rowActionsFor(group)
    .filter((action) => ctx.pathsFor(action, [id]).length > 0)
    .map((action) =>
    action === "resolve" ? (
      <ResolveButton key={action} id={id} ctx={ctx} />
    ) : (
      <ActionButton
        key={action}
        action={action}
        target={id}
        paths={[id]}
        ctx={ctx}
      />
    ),
  );
  const actionBar = (withDiff: boolean) => (
    <div className="absolute right-1 top-0.5 hidden items-center gap-0.5 group-hover:flex group-focus-within:flex">
      {withDiff && diffButton}
      {actions}
    </div>
  );
  // Sibling buttons (not nested): the row opens the file, the hover actions
  // sit beside it.
  const diffButton = (
    <button
      type="button"
      title="Show changes"
      aria-label={`Show changes for ${id}`}
      onClick={() =>
        openFileHistory(id, "WORKTREE").catch((error) => {
          addErrorMessage(
            `Failed to show changes for ${id}: ${(error as Error).message}`,
            "error",
          );
        })
      }
      className={ACTION_BTN}
    >
      <GitCompare className="h-3.5 w-3.5" />
    </button>
  );
  if (!clickable) {
    return (
      <div className="group relative">
        <div
          title={id}
          className={
            rowClass + " text-sm text-muted-foreground group-hover:pr-14"
          }
        >
          {content}
        </div>
        {actionBar(false)}
      </div>
    );
  }
  return (
    <div className="group relative">
      <button
        type="button"
        title={id}
        onClick={() => openChangedFile(id)}
        className={
          rowClass +
          " rounded hover:bg-sidebar-accent text-left text-sm group-hover:pr-[4.5rem] group-focus-within:pr-[4.5rem]"
        }
      >
        {content}
      </button>
      {actionBar(true)}
    </div>
  );
}

// Collapsible folder sub-group inside a status group, styled like the search
// panel's FolderHeaderRow, indented one step past the status header.
function FolderGroup({
  group,
  ctx,
  label,
  fileIds,
  clickable,
  collapsed,
  onToggle,
  iconMeta,
  displayNames,
  plugins,
}: {
  group: ChangeGroupKey;
  ctx: ActionCtx;
  label: string;
  fileIds: string[];
  clickable: boolean;
  collapsed: boolean;
  onToggle: () => void;
  iconMeta: Map<string, IconMeta>;
  displayNames: Map<string, string>;
  plugins: Plugin[];
}) {
  return (
    <div>
      <button
        type="button"
        title={label}
        onClick={onToggle}
        className="w-full flex items-center gap-1.5 h-6 min-w-0 pl-4 pr-2 rounded hover:bg-sidebar-accent text-left text-sm"
      >
        {collapsed ? (
          <ChevronRight className="w-4 h-4 shrink-0 text-faint" />
        ) : (
          <ChevronDown className="w-4 h-4 shrink-0 text-faint" />
        )}
        <span className="flex shrink-0 items-center">
          {collapsed ? (
            <FolderClosed className="w-4 h-4 text-icon-faint" />
          ) : (
            <Folder className="w-4 h-4 text-icon-faint" />
          )}
        </span>
        <span className="truncate flex-1 text-faint">{label}</span>
        <span className="flex-none text-xs text-faint tabular-nums">
          {fileIds.length}
        </span>
      </button>
      {!collapsed &&
        fileIds.map((id) => (
          <ChangedFileRow
            key={id}
            id={id}
            group={group}
            ctx={ctx}
            clickable={clickable}
            iconMeta={iconMeta}
            displayNames={displayNames}
            plugins={plugins}
          />
        ))}
    </div>
  );
}

// Collapsible status group header (styled like search's FolderHeaderRow),
// containing one collapsible folder sub-group per distinct containing folder
// (reuses the search panel's groupResultsByFolder — match counts unused).
function FileGroup({
  ctx,
  groupKey,
  label,
  files,
  clickable,
  collapsedGroups,
  onToggle,
  iconMeta,
  displayNames,
  plugins,
}: {
  ctx: ActionCtx;
  groupKey: ChangeGroupKey;
  label: string;
  files: string[];
  clickable: boolean;
  collapsedGroups: Set<string>;
  onToggle: (key: string) => void;
  iconMeta: Map<string, IconMeta>;
  displayNames: Map<string, string>;
  plugins: Plugin[];
}) {
  if (files.length === 0) return null;
  const collapsed = collapsedGroups.has(groupKey);
  const folders = groupResultsByFolder(
    files.map((id) => ({ id, matchCount: 0 })),
  );
  return (
    <div className="mb-1">
      <div className="group relative">
        <button
          type="button"
          onClick={() => onToggle(groupKey)}
          className="w-full flex items-center gap-1.5 h-6 min-w-0 pr-2 rounded hover:bg-sidebar-accent text-left text-sm"
        >
          {collapsed ? (
            <ChevronRight className="w-4 h-4 shrink-0 text-faint" />
          ) : (
            <ChevronDown className="w-4 h-4 shrink-0 text-faint" />
          )}
          <span className="truncate flex-1 uppercase text-xs text-faint">
            {label}
          </span>
          <span className="flex-none text-xs text-faint tabular-nums group-hover:invisible group-focus-within:invisible">
            {files.length}
          </span>
        </button>
        <div className="absolute right-1 top-0.5 hidden items-center gap-0.5 group-hover:flex group-focus-within:flex">
          {groupActionsFor(groupKey).map((action) => {
            const paths = ctx.pathsFor(action, files);
            return paths.length === 0 ? null : (
              <ActionButton
                key={action}
                action={action}
                group
                target={label}
                paths={paths}
                ctx={ctx}
              />
            );
          })}
        </div>
      </div>
      {!collapsed &&
        folders.map((folder) => (
          <FolderGroup
            key={folder.dir}
            group={groupKey}
            ctx={ctx}
            label={folder.label}
            fileIds={folder.files.map((f) => f.id)}
            clickable={clickable}
            collapsed={collapsedGroups.has(`${groupKey}:${folder.dir}`)}
            onToggle={() => onToggle(`${groupKey}:${folder.dir}`)}
            iconMeta={iconMeta}
            displayNames={displayNames}
            plugins={plugins}
          />
        ))}
    </div>
  );
}

/**
 * Working-tree changes, grouped by status (conflicted/staged/modified/
 * deleted/untracked) and then by folder. Collapse state resets when the
 * project or head commit changes.
 */
export function ChangesSection({
  info,
  iconMeta,
  displayNames,
  plugins,
}: {
  info: GitInfo;
  iconMeta: Map<string, IconMeta>;
  displayNames: Map<string, string>;
  plugins: Plugin[];
}) {
  // Set of *collapsed* group keys — empty means all expanded, so groups default
  // open. Reset when the project or the head commit changes, not on every git
  // refresh (each stage/unstage/discard refreshes, and collapsing must survive).
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    new Set(),
  );
  const projectFolder = useAppSelector((state) => state.projectAPI.folderPath);
  const head = info.commits[0]?.hash ?? null;
  useEffect(() => setCollapsedGroups(new Set()), [projectFolder, head]);
  const toggleGroup = (key: string) =>
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const [localBusy, setBusy] = useState(false);
  // A pull/switch/abort rewrites the working tree and index: actions planned
  // against the pre-op snapshot would act on stale paths, so wait for it.
  const syncBusy = useGitSyncState().busy !== null;
  const busy = localBusy || syncBusy;
  const [discardRequest, setDiscardRequest] = useState<DiscardRequest | null>(
    null,
  );
  const runBusy = async (op: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await op();
    } finally {
      setBusy(false);
    }
  };
  const unstagedSet = new Set(info.unstaged);
  const untrackedSet = new Set(info.not_added);
  const ctx: ActionCtx = {
    busy,
    info,
    pathsFor: (action, paths) =>
      actionPaths(action, paths, unstagedSet, untrackedSet),
    onAction: (action, paths) => {
      if (busy || paths.length === 0) return;
      if (action === "discard") {
        setDiscardRequest({ paths, untracked: new Set(info.not_added) });
      } else if (action === "unstage") {
        void runBusy(() =>
          unstageFiles(withRenameSources(paths, info.stagedRenames)),
        );
      } else {
        void runBusy(() => stageFiles(paths));
      }
    },
  };

  const hasChanges = STATUS_GROUPS.some(
    (g) => (info[g.key] as string[]).length > 0,
  );

  return (
    <>
      <SectionTitle>Changes</SectionTitle>
      <CommitBox info={info} busy={busy} setBusy={setBusy} />
      <DiscardDialog
        request={discardRequest}
        busy={busy}
        onCancel={() => setDiscardRequest(null)}
        onConfirm={(paths) => {
          setDiscardRequest(null);
          void runBusy(() => discardFiles(paths));
        }}
      />
      <div className="px-2">
        {hasChanges ? (
          STATUS_GROUPS.map((g) => (
            <FileGroup
              key={g.key}
              ctx={ctx}
              groupKey={g.key as ChangeGroupKey}
              label={g.label}
              files={info[g.key] as string[]}
              clickable={g.clickable}
              collapsedGroups={collapsedGroups}
              onToggle={toggleGroup}
              iconMeta={iconMeta}
              displayNames={displayNames}
              plugins={plugins}
            />
          ))
        ) : (
          <div className="text-sm text-muted-foreground">
            Working tree clean
          </div>
        )}
      </div>
    </>
  );
}
