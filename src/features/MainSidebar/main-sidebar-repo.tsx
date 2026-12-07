import { useEffect, useMemo } from "react";
import { useAppSelector } from "@/hooks/hooks";
import {
  selectProjectPath,
  selectProjectStructure,
  selectProjectPlugins,
} from "@/API/project-api/project-api.selectors";
import {
  selectGitInfo,
  selectGitLoading,
  selectGitError,
} from "@/API/git-api/git-api.selectors";
import { refreshGitInfo } from "@/API/git-api/git-api";
import { buildIconMetaMap } from "@/lib/icon-meta.core";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import {
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  RefreshCcw,
} from "lucide-react";
import { GitInfo } from "electron/src/project";
import { buildDisplayNameMap } from "./repo/repo-display.core";
import { RepoCommits } from "./repo/repo-commits";
import { BranchSection, RemotesSection } from "./repo/branch-section";
import { ChangesSection } from "./repo/changes-section";
import { SectionTitle } from "./repo/section-title";
import SidebarEmptyState from "./sidebar-empty-state";

// Thin shell: the sections live in ./repo/ (branch-section.tsx,
// changes-section.tsx, repo-commits.tsx) so they can evolve independently.

function RepoBody({ info }: { info: GitInfo }) {
  const projectFolder = useAppSelector(selectProjectPath);
  const structure = useAppSelector(selectProjectStructure);
  const plugins = useAppSelector(selectProjectPlugins);
  // Icon-relevant fields per file id, resolved from the structure in one walk.
  const iconMeta = useMemo(() => buildIconMetaMap(structure), [structure]);
  const displayNames = useMemo(() => buildDisplayNameMap(structure), [structure]);

  if (!info.isRepo) {
    return (
      <SidebarEmptyState
        icon={GitBranch}
        title="Not a Git Repository"
        description="Initialize a repo to see status here."
      />
    );
  }

  return (
    // Radix wraps the content in a `display: table` div that grows to the
    // widest child, so `truncate` (long remote URLs, paths) never kicks in and
    // the panel overflows the sidebar. Force it to block so rows fit the width.
    <ScrollArea className="flex-1 min-h-0 [&_[data-radix-scroll-area-viewport]>div]:!block">
      <div className="px-2 pb-4">
        <BranchSection info={info} />

        <Separator className="my-2" />

        <ChangesSection
          info={info}
          iconMeta={iconMeta}
          displayNames={displayNames}
          plugins={plugins}
        />

        <Separator className="my-2" />

        {/* Recent commits */}
        <SectionTitle>
          <GitCommitHorizontal className="h-3.5 w-3.5" /> Recent commits
        </SectionTitle>
        <div className="px-2">
          {info.commits.length === 0 ? (
            <div className="text-sm text-muted-foreground">No commits yet</div>
          ) : (
            <RepoCommits
              projectFolder={projectFolder ?? ""}
              commits={info.commits}
              iconMeta={iconMeta}
              plugins={plugins}
            />
          )}
        </div>

        <Separator className="my-2" />

        <RemotesSection remotes={info.remotes} />
      </div>
    </ScrollArea>
  );
}

function MainSidebarRepo() {
  const projectFolder = useAppSelector(selectProjectPath);
  const info = useAppSelector(selectGitInfo);
  const loading = useAppSelector(selectGitLoading);
  const error = useAppSelector(selectGitError);

  // Refresh on mount and whenever the open project changes.
  // Also owns the `.git` watcher (main process pushes `onGitChanged`) and a
  // throttled refresh on window focus, since edits made by other tools do not
  // touch `.git`.
  useEffect(() => {
    refreshGitInfo();
    if (!projectFolder) return;

    window.project.watchGitRepo(projectFolder).catch(() => undefined);
    const unsubscribe = window.project.onGitChanged(() => {
      refreshGitInfo();
    });

    let lastFocusRefresh = Date.now();
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefresh < 2000) return;
      lastFocusRefresh = now;
      refreshGitInfo();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      window.removeEventListener("focus", onFocus);
      unsubscribe();
      window.project.unwatchGitRepo().catch(() => undefined);
    };
  }, [projectFolder]);

  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      <div className="flex flex-row items-center justify-between h-7 flex-none px-2.5">
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
          Repo
        </span>
        <div className="flex flex-row items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            disabled={!projectFolder}
            className="h-5 w-5 text-faint hover:text-foreground"
            onClick={() => refreshGitInfo()}
          >
            <RefreshCcw className="h-[13px] w-[13px]" />
          </Button>
        </div>
      </div>
      {!projectFolder ? (
        <SidebarEmptyState
          icon={FolderGit2}
          title="No Project Open"
          description="Open a project to see its git status."
        />
      ) : loading && !info ? (
        <div className="p-2 text-sm text-muted-foreground">Loading…</div>
      ) : error && !info ? (
        <div className="p-2 text-sm text-destructive">{error}</div>
      ) : info ? (
        <RepoBody info={info} />
      ) : null}
    </div>
  );
}

export default MainSidebarRepo;
