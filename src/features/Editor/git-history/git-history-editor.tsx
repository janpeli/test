import { useCallback, useEffect, useRef, useState } from "react";
import * as monaco from "monaco-editor";
import { AlignJustify, Columns } from "lucide-react";
import type { GitCommit } from "electron/src/project";
import { useAppSelector, useAppSelectorWithParams } from "@/hooks/hooks";
import { selectOpenFile } from "@/API/editor-api/editor-api.selectors";
import { setHistorySelection } from "@/API/editor-api/editor-api";
import { selectEditorFontSize } from "@/API/GUI-api/editor-font-size.slice";
import { selectGitInfo } from "@/API/git-api/git-api.selectors";
import { absoluteDate, relativeDate } from "@/lib/relative-date.core";
import { languageForFile } from "../monaco-language.core";
import {
  WORKTREE,
  commitDiffSides,
  defaultSelection,
  hasWorktreeChanges,
  keepSelectionAfterReload,
  minimalReplace,
  readSideBySide,
  shouldShowWorktree,
  writeSideBySide,
} from "./git-history.core";

type GitHistoryEditorProps = {
  editorIdx: number;
};

/** History + HEAD content of one file, as last read from git. */
type LoadedHistory = {
  fileId: string;
  commits: GitCommit[];
  // HEAD content; null = not in HEAD (untracked/new); undefined = read failed.
  head: string | null | undefined;
};

type DiffModels = {
  original: monaco.editor.ITextModel;
  modified: monaco.editor.ITextModel;
};

const FONT_FAMILY =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Updates a model to `text` with one minimal edit (keeps the diff's scroll). */
function applyInPlace(model: monaco.editor.ITextModel, text: string) {
  const r = minimalReplace(model.getValue(), text);
  if (!r) return;
  const start = model.getPositionAt(r.start);
  const end = model.getPositionAt(r.end);
  model.applyEdits([
    {
      range: new monaco.Range(
        start.lineNumber,
        start.column,
        end.lineNumber,
        end.column
      ),
      text: r.text,
    },
  ]);
}

/**
 * HISTORY pane: the git history of the open file plus a read-only Monaco diff
 * editor. The list shows a pinned "Uncommitted changes" entry (HEAD vs the
 * live, possibly unsaved `EditedFile.content`) and the commits that touched the
 * file (newest first, following renames). Selecting a commit diffs the file at
 * its parent (`<hash>^`, pre-rename path) against the commit itself.
 *
 * The selection lives in the store (`EditedFile.historySelection`, see
 * `openFileHistory()` in editor-api.ts). File contents are read in the main
 * process (`getFileGitHistory` / `getFileAtRevision`) — this pane never
 * mutates the repo. It only fetches while the HISTORY view is shown, and
 * re-fetches whenever the git info in the store changes (save, watcher).
 */
function GitHistoryEditor({ editorIdx }: GitHistoryEditorProps) {
  const openFile = useAppSelectorWithParams(selectOpenFile, { editorIdx });
  const folderPath = useAppSelector((s) => s.projectAPI.folderPath);
  const gitInfo = useAppSelector(selectGitInfo);
  const fontSize = useAppSelector(selectEditorFontSize);

  // The file id is its project-relative path — the value the git readers expect.
  const fileId = openFile?.id;
  const isNew = openFile?.isNew ?? false;
  const isDirty = openFile?.isDirty ?? false;
  const liveContent = openFile?.content ?? "";
  const storedSelection = openFile?.historySelection;
  const visible = openFile?.activeViews.includes("HISTORY") ?? false;

  const containerRef = useRef<HTMLDivElement>(null);
  const diffRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const modelsRef = useRef<DiffModels | null>(null);
  // Identity of the diff currently shown, so re-showing the pane (or an
  // unrelated re-render) doesn't refetch/recreate the same diff.
  const shownKeyRef = useRef<string | null>(null);

  const [loaded, setLoaded] = useState<LoadedHistory | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [sideBySide, setSideBySide] = useState(() =>
    readSideBySide(window.localStorage)
  );

  // Only trust loaded data that belongs to the file currently shown.
  const data = loaded && loaded.fileId === fileId ? loaded : null;
  const commits = data?.commits ?? [];
  const head = data?.head;
  const isRepo = gitInfo?.isRepo ?? commits.length > 0;
  const hasChanges = hasWorktreeChanges(head, liveContent);
  const selection =
    storedSelection ??
    (data ? defaultSelection(hasChanges, isRepo, commits) : undefined);
  const showWorktree = shouldShowWorktree({
    isRepo,
    hasChanges,
    selected: selection === WORKTREE,
  });

  // Latest values for async callbacks / effects that must not re-run on them.
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  const selectionRef = useRef(storedSelection);
  selectionRef.current = storedSelection;
  const liveContentRef = useRef(liveContent);
  liveContentRef.current = liveContent;
  const headRef = useRef(head);
  headRef.current = head;

  // --- Theme (MutationObserver pattern, see CLAUDE.md) and font size --------
  const [isDark, setIsDark] = useState(
    document.documentElement.classList.contains("dark")
  );
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsDark(document.documentElement.classList.contains("dark"));
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    monaco.editor.setTheme(isDark ? "vs-dark" : "vs");
  }, [isDark]);
  useEffect(() => {
    diffRef.current?.updateOptions({ fontSize });
  }, [fontSize]);

  // --- Diff editor lifecycle ------------------------------------------------
  useEffect(() => {
    if (!containerRef.current || diffRef.current) return;
    diffRef.current = monaco.editor.createDiffEditor(containerRef.current, {
      theme: document.documentElement.classList.contains("dark")
        ? "vs-dark"
        : "vs",
      // Hidden panes sit at width 0; automaticLayout relayouts on unhide.
      automaticLayout: true,
      readOnly: true,
      originalEditable: false,
      domReadOnly: true,
      renderSideBySide: sideBySide,
      // Honour the toolbar toggle even in a narrow split pane.
      useInlineViewWhenSpaceIsLimited: false,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontSize,
      fontFamily: FONT_FAMILY,
      fontLigatures: true,
    });
    return () => {
      const editor = diffRef.current;
      const models = modelsRef.current;
      editor?.setModel(null);
      editor?.dispose();
      models?.original.dispose();
      models?.modified.dispose();
      diffRef.current = null;
      modelsRef.current = null;
      shownKeyRef.current = null;
    };
    // Runs once on mount; fontSize/sideBySide are only initial values here —
    // live changes go through updateOptions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Swaps in fresh models for a new diff and disposes the previous pair. */
  const showDiff = useCallback(
    (key: string, original: string, modified: string, language: string) => {
      const editor = diffRef.current;
      if (!editor) return;
      const prev = modelsRef.current;
      const next: DiffModels = {
        original: monaco.editor.createModel(original, language),
        modified: monaco.editor.createModel(modified, language),
      };
      editor.setModel(next);
      modelsRef.current = next;
      shownKeyRef.current = key;
      prev?.original.dispose();
      prev?.modified.dispose();
    },
    []
  );

  const toggleSideBySide = () => {
    const next = !sideBySide;
    setSideBySide(next);
    writeSideBySide(window.localStorage, next);
    diffRef.current?.updateOptions({ renderSideBySide: next });
  };

  // --- History + HEAD fetch -------------------------------------------------
  // Re-runs on file/project change, when the pane is shown, and whenever the
  // git info in the store changes (saves, commits, Task B's watcher).
  // Race-guarded so a slow fetch for a previous file can't overwrite the
  // current one.
  useEffect(() => {
    if (!visible) return;
    if (!folderPath || !fileId) {
      setLoaded(null);
      setListError(null);
      return;
    }
    if (isNew) {
      // Never saved: not on disk, so not in git either.
      setLoaded({ fileId, commits: [], head: null });
      setListError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    Promise.all([
      window.project.getFileGitHistory(folderPath, fileId),
      window.project.getFileAtRevision(folderPath, fileId, "HEAD"),
    ])
      .then(([history, headContent]) => {
        if (cancelled) return;
        const next: LoadedHistory = {
          fileId,
          commits: history,
          head: headContent,
        };
        const prevLoaded = loadedRef.current;
        const prev = prevLoaded?.fileId === fileId ? prevLoaded : undefined;
        const current = selectionRef.current;
        if (
          current !== undefined &&
          !keepSelectionAfterReload({
            selection: current,
            prev,
            next,
            liveContent: liveContentRef.current,
          })
        ) {
          // Dispatch the new default computed from the *fresh* data rather
          // than `undefined`: the store update re-renders synchronously while
          // `loaded` still holds the previous HEAD, so the pin-default effect
          // below would otherwise re-pin a default derived from stale data
          // (e.g. WORKTREE right after its changes were committed).
          setHistorySelection(
            fileId,
            defaultSelection(
              hasWorktreeChanges(next.head, liveContentRef.current),
              true,
              next.commits
            )
          );
        }
        setLoaded(next);
        setListError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        setLoaded({ fileId, commits: [], head: undefined });
        setListError(errorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, folderPath, fileId, isNew, gitInfo]);

  // Pin the default selection once the data is known, so it doesn't jump
  // between WORKTREE and the newest commit as the user types.
  useEffect(() => {
    if (!visible || !fileId || storedSelection !== undefined) return;
    if (selection !== undefined) setHistorySelection(fileId, selection);
  }, [visible, fileId, storedSelection, selection]);

  // --- Diff for the selection -----------------------------------------------
  const selectedCommit =
    selection && selection !== WORKTREE
      ? commits.find((c) => c.hash === selection)
      : undefined;
  const sides =
    selection && selection !== WORKTREE && fileId
      ? commitDiffSides(selection, selectedCommit, fileId)
      : undefined;
  const originalPath = sides?.original.path;
  const modifiedPath = sides?.modified.path;

  useEffect(() => {
    if (!visible || !fileId || !folderPath) return;
    const language = languageForFile(fileId);
    if (!selection) {
      const key = `${fileId}\0`;
      if (shownKeyRef.current !== key) showDiff(key, "", "", language);
      setDiffError(null);
      setDiffLoading(false);
      return;
    }
    if (selection === WORKTREE) {
      // Built from current values; kept live by the in-place effect below.
      const key = `${fileId}\0${WORKTREE}`;
      if (shownKeyRef.current !== key) {
        showDiff(key, headRef.current ?? "", liveContentRef.current, language);
      }
      setDiffError(null);
      setDiffLoading(false);
      return;
    }
    if (!originalPath || !modifiedPath) return;
    // Commits are immutable: a diff already shown never needs refetching.
    const key = `${fileId}\0${selection}\0${originalPath}\0${modifiedPath}`;
    if (shownKeyRef.current === key) return;
    let cancelled = false;
    setDiffLoading(true);
    Promise.all([
      window.project.getFileAtRevision(folderPath, originalPath, `${selection}^`),
      window.project.getFileAtRevision(folderPath, modifiedPath, selection),
    ])
      .then(([original, modified]) => {
        if (cancelled) return;
        showDiff(key, original ?? "", modified ?? "", language);
        setDiffError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        // Clear the stale diff; key stays unset so a later visit retries.
        showDiff(`${key}\0error`, "", "", language);
        setDiffError(errorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, folderPath, fileId, selection, originalPath, modifiedPath, showDiff]);

  // Working-tree diff follows the live content (per keystroke) and HEAD in
  // place — no editor/model recreation, no HEAD refetch. Skipped while hidden;
  // re-syncs when the pane is shown again.
  useEffect(() => {
    if (!visible || selection !== WORKTREE || !fileId) return;
    if (shownKeyRef.current !== `${fileId}\0${WORKTREE}`) return;
    const models = modelsRef.current;
    if (!models) return;
    applyInPlace(models.original, head ?? "");
    applyInPlace(models.modified, liveContent);
  }, [visible, selection, fileId, head, liveContent]);

  // --- Render ---------------------------------------------------------------
  const select = (value: string) => {
    if (fileId) setHistorySelection(fileId, value);
  };

  const hasEntries = showWorktree || commits.length > 0;
  const emptyMessage =
    loading && !data
      ? "Loading history…"
      : listError
        ? `Could not read git history: ${listError}`
        : isRepo
          ? "No git history for this file."
          : "Not a git repository.";

  const diffLabel =
    selection === WORKTREE
      ? head === null
        ? "New file (not in HEAD) ↔ working tree"
        : "HEAD ↔ working tree"
      : selection
        ? `${selection.slice(0, 7)}^ ↔ ${selection.slice(0, 7)}${
            originalPath && originalPath !== modifiedPath
              ? ` (renamed from ${originalPath})`
              : ""
          }`
        : "";

  const rowClass = (selected: boolean) =>
    `flex items-center gap-2 px-3 py-1.5 text-xs text-left border-b last:border-b-0 hover:bg-accent/50 ${
      selected ? "bg-accent" : ""
    }`;

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-background">
      <div
        className="flex flex-col overflow-auto border-b shrink-0"
        style={{ maxHeight: "40%" }}
      >
        {hasEntries ? (
          <>
            {showWorktree && (
              <button
                type="button"
                onClick={() => select(WORKTREE)}
                className={rowClass(selection === WORKTREE)}
              >
                <span className="font-mono text-muted-foreground shrink-0 w-[7ch]">
                  ●
                </span>
                <span className="truncate flex-1 font-medium">
                  Uncommitted changes
                  {!hasChanges && (
                    <span className="ml-2 font-normal text-muted-foreground">
                      (none)
                    </span>
                  )}
                </span>
                {isDirty && (
                  <span className="shrink-0 rounded border px-1 text-[10px] text-muted-foreground">
                    unsaved
                  </span>
                )}
              </button>
            )}
            {commits.map((commit) => (
              <button
                key={commit.hash}
                type="button"
                onClick={() => select(commit.hash)}
                className={rowClass(commit.hash === selection)}
                title={commit.oldPath ? `Renamed from ${commit.oldPath}` : undefined}
              >
                <span className="font-mono text-muted-foreground shrink-0 w-[7ch]">
                  {commit.hash.slice(0, 7)}
                </span>
                <span className="truncate flex-1">{commit.message}</span>
                <span className="text-muted-foreground shrink-0 truncate max-w-[8rem]">
                  {commit.author_name}
                </span>
                <span
                  className="text-muted-foreground shrink-0"
                  title={absoluteDate(commit.date)}
                >
                  {relativeDate(commit.date)}
                </span>
              </button>
            ))}
          </>
        ) : (
          <div className="px-3 py-4 text-xs text-muted-foreground">
            {emptyMessage}
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 px-3 h-[26px] border-b shrink-0 text-[11px] text-muted-foreground">
        <span className="truncate flex-1" title={diffLabel}>
          {diffError
            ? `Could not load diff: ${diffError}`
            : diffLoading
              ? "Loading diff…"
              : diffLabel}
        </span>
        <button
          type="button"
          onClick={toggleSideBySide}
          className="flex items-center gap-1 rounded px-1.5 h-[20px] hover:bg-accent hover:text-accent-foreground"
          title={sideBySide ? "Switch to inline diff" : "Switch to side-by-side diff"}
        >
          {sideBySide ? (
            <Columns className="h-[13px] w-[13px]" />
          ) : (
            <AlignJustify className="h-[13px] w-[13px]" />
          )}
          {sideBySide ? "Side by side" : "Inline"}
        </button>
      </div>
      <div ref={containerRef} className="flex-1 overflow-hidden" />
    </div>
  );
}

export default GitHistoryEditor;
