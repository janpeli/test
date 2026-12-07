import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpFromLine,
  Check,
  ChevronDown,
  GitBranch,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  X,
} from "lucide-react";
import type { GitInfo, GitRemote } from "electron/src/project";
import { useAppSelector } from "@/hooks/hooks";
import { selectProjectPath } from "@/API/project-api/project-api.selectors";
import {
  clearGitSyncError,
  dirtyEditorFiles,
  gitAbortMergeInProgress,
  gitFetchProject,
  gitPullProject,
  gitPushProject,
  gitSwitchToBranch,
  hintForKind,
  useGitSyncState,
  type SyncOp,
} from "@/API/git-api/git-sync-api";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { SectionTitle } from "./section-title";
import { syncEnablement, type Enablement } from "./sync-actions.core";
import { BranchCreateDialog } from "./branch-create-dialog";
import { SyncMergeBanner } from "./sync-merge-banner";
import { SyncDirtyDialog, type DirtyPrompt } from "./sync-dirty-dialog";

function SyncButton({
  op,
  label,
  icon: Icon,
  enablement,
  busy,
  onClick,
}: {
  op: SyncOp;
  label: string;
  icon: typeof RefreshCw;
  enablement: Enablement;
  busy: SyncOp | null;
  onClick: () => void;
}) {
  const running = busy === op;
  return (
    // Disabled buttons get no pointer events, so the tooltip rides a wrapper.
    <span title={enablement.title} className="flex-1 min-w-0">
      <Button
        variant="outline"
        size="sm"
        aria-label={label}
        aria-busy={running || undefined}
        data-sync-op={op}
        className="h-6 w-full px-1.5 gap-1 text-xs"
        disabled={!enablement.enabled}
        onClick={onClick}
      >
        {running ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : (
          <Icon className="h-3 w-3" />
        )}
        {label}
      </Button>
    </span>
  );
}

/**
 * Branch name + switcher, ahead/behind, upstream tracking, Fetch / Pull / Push
 * and the merge-in-progress banner. Ops run one at a time (git-sync-api.ts);
 * pull / switch / abort refuse to run over unsaved editors and prompt to save
 * first.
 */
export function BranchSection({ info }: { info: GitInfo }) {
  const projectFolder = useAppSelector(selectProjectPath);
  const { busy, lastError } = useGitSyncState();
  const [createOpen, setCreateOpen] = useState(false);
  const [dirtyPrompt, setDirtyPrompt] = useState<DirtyPrompt | null>(null);

  // An inline error belongs to the project it happened in.
  useEffect(() => {
    clearGitSyncError();
  }, [projectFolder]);

  const enable = syncEnablement(info, busy !== null);
  // [] on an unborn branch: show the current (unborn) branch name alone.
  const branches =
    info.localBranches.length > 0
      ? info.localBranches
      : info.branch
        ? [info.branch]
        : [];

  /** Runs `op` now, or after "Save all and continue" when editors are dirty. */
  const guarded = (action: string, op: () => void) => {
    const files = dirtyEditorFiles();
    if (files.length > 0) setDirtyPrompt({ action, files, proceed: op });
    else op();
  };

  const hint = lastError ? hintForKind(lastError.kind) : undefined;

  return (
    <>
      {info.mergeInProgress && (
        <SyncMergeBanner
          conflictedCount={info.conflicted.length}
          conflictedOutside={info.conflictedOutside}
          disabled={busy !== null}
          onAbort={() =>
            guarded("Aborting the merge", () => void gitAbortMergeInProgress())
          }
        />
      )}

      <SectionTitle>
        <GitBranch className="h-3.5 w-3.5" /> Branch
      </SectionTitle>
      <div className="px-2 mb-3">
        <div className="flex items-center gap-2 text-sm min-w-0">
          {/* Non-modal: its items open dialogs (create / save-first), and a
              modal menu closing under a just-opened Dialog can leave the body
              with pointer-events:none. */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                aria-label="Switch branch"
                title={enable.switchBranch.title}
                disabled={busy !== null}
                className="h-6 px-1.5 -ml-1.5 gap-1 min-w-0 font-medium text-sm"
              >
                {busy === "switch" || busy === "create" ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : null}
                <span className="truncate">{info.branch ?? "(detached)"}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto min-w-[12rem]">
              {branches.map((name) => {
                const current = name === info.branch;
                return (
                  <DropdownMenuItem
                    key={name}
                    data-branch={name}
                    disabled={!current && !enable.switchBranch.enabled}
                    onSelect={() => {
                      if (current) return;
                      guarded(`Switching to ${name}`, () => void gitSwitchToBranch(name));
                    }}
                    className="gap-2"
                  >
                    <Check
                      className={cn("h-3.5 w-3.5 shrink-0", !current && "invisible")}
                    />
                    <span className="truncate font-mono text-xs">{name}</span>
                  </DropdownMenuItem>
                );
              })}
              {branches.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                disabled={!enable.createBranch.enabled}
                title={enable.createBranch.title}
                onSelect={() => setCreateOpen(true)}
                className="gap-2"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                Create branch…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {(info.ahead > 0 || info.behind > 0) && (
            <span className="flex items-center gap-1 text-muted-foreground">
              {info.ahead > 0 && (
                <span className="flex items-center" title={`${info.ahead} ahead`}>
                  <ArrowUp className="h-3.5 w-3.5" />
                  {info.ahead}
                </span>
              )}
              {info.behind > 0 && (
                <span className="flex items-center" title={`${info.behind} behind`}>
                  <ArrowDown className="h-3.5 w-3.5" />
                  {info.behind}
                </span>
              )}
            </span>
          )}
        </div>
        {info.tracking && (
          <div className="text-xs text-muted-foreground mt-0.5">
            tracking {info.tracking}
            {info.upstreamGone && <span className="text-destructive"> (gone)</span>}
          </div>
        )}

        <div className="flex items-center gap-1 mt-1.5" role="group" aria-label="Sync">
          <SyncButton
            op="fetch"
            label="Fetch"
            icon={RefreshCw}
            enablement={enable.fetch}
            busy={busy}
            onClick={() => void gitFetchProject()}
          />
          <SyncButton
            op="pull"
            label="Pull"
            icon={ArrowDownToLine}
            enablement={enable.pull}
            busy={busy}
            onClick={() => guarded("Pull", () => void gitPullProject())}
          />
          <SyncButton
            op="push"
            label="Push"
            icon={ArrowUpFromLine}
            enablement={enable.push}
            busy={busy}
            onClick={() => void gitPushProject()}
          />
        </div>

        {lastError && (
          <div
            role="alert"
            data-git-error-kind={lastError.kind}
            className="mt-1.5 flex items-start gap-1 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1 text-xs text-destructive"
          >
            <div className="flex-1 min-w-0 whitespace-pre-line break-words">
              {lastError.message}
              {hint && <div className="mt-1 text-muted-foreground">{hint}</div>}
            </div>
            <button
              type="button"
              aria-label="Dismiss git error"
              className="shrink-0 opacity-70 hover:opacity-100"
              onClick={clearGitSyncError}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      <BranchCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        existing={info.localBranches}
        currentBranch={info.branch}
        unborn={!info.hasCommits}
        merging={info.mergeInProgress}
      />
      <SyncDirtyDialog prompt={dirtyPrompt} onClose={() => setDirtyPrompt(null)} />
    </>
  );
}

/** The repository's remotes (name + fetch URL). */
export function RemotesSection({ remotes }: { remotes: GitRemote[] }) {
  return (
    <>
      <SectionTitle>
        <Server className="h-3.5 w-3.5" /> Remotes
      </SectionTitle>
      <div className="px-2">
        {remotes.length === 0 ? (
          <div className="text-sm text-muted-foreground">No remotes</div>
        ) : (
          <ul className="space-y-1">
            {remotes.map((r) => (
              <li key={r.name} className="text-sm">
                <span className="font-medium">{r.name}</span>
                <div
                  className="text-xs font-mono text-muted-foreground truncate"
                  title={r.url}
                >
                  {r.url}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
