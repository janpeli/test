import { useEffect, useMemo, useRef, useState } from "react";
import { openFileHistory } from "@/API/editor-api/editor-api";
import { addErrorMessage } from "@/API/GUI-api/status-panel-api";
import { resultName } from "@/API/search-api/search-grouping.core";
import { FileIcon } from "@/lib/file-icon";
import { extensionOf } from "@/lib/icon-meta.core";
import type { IconMeta } from "@/lib/icon-meta.core";
import { absoluteDate, relativeDate } from "@/lib/relative-date.core";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { GitCommit, GitCommitFile, Plugin } from "electron/src/project";
import {
  COMMIT_PAGE_SIZE,
  filterCommits,
  mergeCommits,
  parentFolder,
  statusPresentation,
} from "./repo-commits.core";

type FilesEntry =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ok"; files: GitCommitFile[] };

function CommitFileRow({
  file,
  hash,
  iconMeta,
  plugins,
}: {
  file: GitCommitFile;
  hash: string;
  iconMeta: Map<string, IconMeta>;
  plugins: Plugin[];
}) {
  const name = resultName(file.path);
  const meta = iconMeta.get(file.path);
  const st = statusPresentation(file.status);
  const deleted = file.status === "D";
  const exists = iconMeta.has(file.path);
  const enabled = !deleted && exists;
  const folder = parentFolder(file.path);
  const rename = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path;
  const tip = deleted
    ? `${st.label}: file was deleted in this commit`
    : !exists
      ? "File no longer exists in the project"
      : `${st.label}: ${rename}`;

  return (
    <div title={tip}>
      <button
        type="button"
        disabled={!enabled}
        aria-label={`${st.label} ${file.path}`}
        onClick={() =>
          openFileHistory(file.path, hash).catch((error) =>
            addErrorMessage(
              `Failed to open history of ${file.path}: ${(error as Error).message}`,
              "error"
            )
          )
        }
        className="w-full flex items-center gap-1.5 h-6 min-w-0 pl-6 pr-2 rounded text-left text-sm hover:bg-sidebar-accent disabled:opacity-50 disabled:hover:bg-transparent disabled:cursor-default"
      >
        <span
          className={"flex-none w-3 text-xs font-mono font-semibold " + st.className}
        >
          {st.letter}
        </span>
        <span className="flex shrink-0 items-center">
          <FileIcon
            name={name}
            sufix={meta?.sufix ?? extensionOf(name)}
            plugin_uuid={meta?.plugin_uuid ?? null}
            plugins={plugins}
          />
        </span>
        <span className={"truncate" + (deleted ? " line-through" : "")}>
          {name}
        </span>
        {folder && (
          <span className="truncate text-xs text-faint min-w-0">{folder}</span>
        )}
      </button>
    </div>
  );
}

function CommitRow({
  commit,
  expanded,
  entry,
  onToggle,
  iconMeta,
  plugins,
}: {
  commit: GitCommit;
  expanded: boolean;
  entry: FilesEntry | undefined;
  onToggle: () => void;
  iconMeta: Map<string, IconMeta>;
  plugins: Plugin[];
}) {
  return (
    <li className="text-sm">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        title={commit.message}
        className="w-full flex items-start gap-1 min-w-0 py-0.5 pr-1 rounded text-left hover:bg-sidebar-accent"
      >
        {expanded ? (
          <ChevronDown className="w-4 h-4 mt-0.5 shrink-0 text-faint" />
        ) : (
          <ChevronRight className="w-4 h-4 mt-0.5 shrink-0 text-faint" />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="font-mono text-xs text-muted-foreground">
              {commit.hash.slice(0, 7)}
            </span>
            <span className="truncate">{commit.message}</span>
          </span>
          <span
            className="block text-xs text-muted-foreground truncate"
            title={absoluteDate(commit.date)}
          >
            {commit.author_name} · {relativeDate(commit.date)}
          </span>
        </span>
      </button>
      {expanded && (
        <div className="mt-0.5">
          {!entry || entry.state === "loading" ? (
            <div className="pl-6 text-xs text-faint h-6 flex items-center">
              Loading files…
            </div>
          ) : entry.state === "error" ? (
            <div className="pl-6 text-xs text-destructive">{entry.message}</div>
          ) : entry.files.length === 0 ? (
            <div className="pl-6 text-xs text-faint h-6 flex items-center">
              No files in this project
            </div>
          ) : (
            entry.files.map((f) => (
              <CommitFileRow
                key={f.path + f.status}
                file={f}
                hash={commit.hash}
                iconMeta={iconMeta}
                plugins={plugins}
              />
            ))
          )}
        </div>
      )}
    </li>
  );
}

export function RepoCommits({
  projectFolder,
  commits,
  iconMeta,
  plugins,
}: {
  projectFolder: string;
  commits: GitCommit[];
  iconMeta: Map<string, IconMeta>;
  plugins: Plugin[];
}) {
  const head = commits[0]?.hash ?? null;
  const [extra, setExtra] = useState<GitCommit[]>([]);
  const [hasMore, setHasMore] = useState(commits.length >= COMMIT_PAGE_SIZE);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [files, setFiles] = useState<Record<string, FilesEntry>>({});
  const [filter, setFilter] = useState("");

  // Generation counter: bumped on project change so in-flight responses for a
  // previous project are dropped.
  const projectRef = useRef(projectFolder);
  const headGen = useRef(0);

  useEffect(() => {
    projectRef.current = projectFolder;
    setFiles({});
    setFilter("");
  }, [projectFolder]);

  useEffect(() => {
    headGen.current++;
    setExtra([]);
    setExpanded(new Set());
    setMoreError(null);
    setLoadingMore(false);
    setHasMore(commits.length >= COMMIT_PAGE_SIZE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectFolder, head]);

  const all = useMemo(() => mergeCommits(commits, extra), [commits, extra]);
  const visible = useMemo(() => filterCommits(all, filter), [all, filter]);

  const loadMore = async () => {
    const project = projectFolder;
    const gen = headGen.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await window.project.getCommitLog(
        project,
        all.length,
        COMMIT_PAGE_SIZE
      );
      if (projectRef.current !== project || headGen.current !== gen) return;
      setExtra((prev) => mergeCommits(prev, page));
      if (page.length < COMMIT_PAGE_SIZE) setHasMore(false);
    } catch (error) {
      if (projectRef.current !== project || headGen.current !== gen) return;
      setMoreError((error as Error).message);
    } finally {
      if (projectRef.current === project && headGen.current === gen) {
        setLoadingMore(false);
      }
    }
  };

  const loadFiles = async (hash: string) => {
    const project = projectFolder;
    setFiles((prev) => ({ ...prev, [hash]: { state: "loading" } }));
    try {
      const list = await window.project.getCommitFiles(project, hash);
      if (projectRef.current !== project) return;
      setFiles((prev) => ({ ...prev, [hash]: { state: "ok", files: list } }));
    } catch (error) {
      if (projectRef.current !== project) return;
      setFiles((prev) => ({
        ...prev,
        [hash]: { state: "error", message: (error as Error).message },
      }));
    }
  };

  const toggle = (hash: string) => {
    const opening = !expanded.has(hash);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (opening) next.add(hash);
      else next.delete(hash);
      return next;
    });
    // Cached per hash: only fetch the first time (or retry after an error).
    const entry = files[hash];
    if (opening && (!entry || entry.state === "error")) loadFiles(hash);
  };

  return (
    <div>
      <input
        type="text"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filter commits…"
        aria-label="Filter commits"
        className="w-full h-6 mb-1.5 px-2 rounded border border-input bg-transparent text-sm placeholder:text-faint focus:outline-none focus:ring-1 focus:ring-ring"
      />
      {visible.length === 0 ? (
        <div className="text-sm text-muted-foreground">No matching commits</div>
      ) : (
        <ul className="space-y-1">
          {visible.map((c) => (
            <CommitRow
              key={c.hash}
              commit={c}
              expanded={expanded.has(c.hash)}
              entry={files[c.hash]}
              onToggle={() => toggle(c.hash)}
              iconMeta={iconMeta}
              plugins={plugins}
            />
          ))}
        </ul>
      )}
      {moreError && (
        <div className="mt-1 text-xs text-destructive">{moreError}</div>
      )}
      {hasMore && (
        <button
          type="button"
          disabled={loadingMore}
          onClick={loadMore}
          className="mt-1.5 w-full h-6 rounded text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground disabled:opacity-50"
        >
          {loadingMore ? "Loading…" : "Load more"}
        </button>
      )}
    </div>
  );
}
