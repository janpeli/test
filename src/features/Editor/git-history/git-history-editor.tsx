import { useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import * as monaco from "monaco-editor";
import { AlignJustify, Columns, RotateCcw } from "lucide-react";
import type { GitCommit } from "electron/src/project";
import { useAppSelector, useAppSelectorWithParams } from "@/hooks/hooks";
import {
  selectOpenFile,
  selectOpenFileProducts,
} from "@/API/editor-api/editor-api.selectors";
import { useDisplayedViews } from "../editor-layout";
import { setHistorySelection } from "@/API/editor-api/editor-api";
import { selectEditorFontSize } from "@/API/GUI-api/editor-font-size.slice";
import { selectGitInfo } from "@/API/git-api/git-api.selectors";
import { selectSchemaByFileId } from "@/API/project-api/project-api.selectors";
import { absoluteDate, relativeDate } from "@/lib/relative-date.core";
import { languageForFile } from "../monaco-language.core";
import {
  WORKTREE,
  commitDiffSides,
  defaultSelection,
  hasWorktreeChanges,
  keepSelectionAfterReload,
  minimalReplace,
  previewKindFor,
  readHistoryView,
  readSideBySide,
  resolveHistoryView,
  restoreState,
  shouldShowWorktree,
  writeHistoryView,
  writeSideBySide,
  type HistoryViewMode,
} from "./git-history.core";
import { HistoryToolbar, HistoryViewSwitch, type HistoryViewOption } from "./history-toolbar";
import { FieldDiffView } from "./field-diff-view";
import { useFieldDiff } from "./use-field-diff";
import { HistoryPreview } from "./history-preview";
import { RestoreConfirmDialog } from "./restore-confirm-dialog";
import { restoreRevisionContent } from "./restore-revision";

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

/** Contents of both sides of the commit diff last fetched (null = absent). */
type CommitTexts = {
  key: string;
  original: string | null;
  modified: string | null;
};

type DiffModels = {
  original: monaco.editor.ITextModel;
  modified: monaco.editor.ITextModel;
};

const FONT_FAMILY =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Identity of a commit diff (file + commit + both side paths). */
const commitDiffKey = (
  fileId: string,
  hash: string,
  originalPath: string,
  modifiedPath: string
) => `${fileId}\0${hash}\0${originalPath}\0${modifiedPath}`;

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
 *
 * The selected diff is shown in one of the HISTORY_VIEW_MODES (switch in the
 * toolbar, preference in localStorage): "text" (Monaco diff, always available)
 * "fields" (field-level diff via `diffFields`, only for object files whose
 * both sides parse — otherwise it falls back to text with a note) or
 * "preview" (the selected revision rendered like the file's own view —
 * product / canvas / drawio / markdown, see `previewKindFor`). The diff
 * editor stays mounted while another mode is shown.
 *
 * "Restore this version" (toolbar action, commits only) loads the commit's
 * version into the editor as an unsaved edit — see restore-revision.ts.
 */
function GitHistoryEditor({ editorIdx }: GitHistoryEditorProps) {
  const openFile = useAppSelectorWithParams(selectOpenFile, { editorIdx });
  const folderPath = useAppSelector((s) => s.projectAPI.folderPath);
  const gitInfo = useAppSelector(selectGitInfo);
  const fontSize = useAppSelector(selectEditorFontSize);
  const yamlSchema = useAppSelectorWithParams(selectSchemaByFileId, {
    fileId: openFile?.id ?? "",
  });
  const products = useAppSelectorWithParams(selectOpenFileProducts, { editorIdx });

  // The file id is its project-relative path — the value the git readers expect.
  const fileId = openFile?.id;
  const isNew = openFile?.isNew ?? false;
  const isDirty = openFile?.isDirty ?? false;
  const liveContent = openFile?.content ?? "";
  const storedSelection = openFile?.historySelection;
  // "Displayed", not merely active: a narrow editor shows only one view.
  const visible = useDisplayedViews(editorIdx).includes("HISTORY");
  // Same gate as the FORM pane (editor-form-panels.tsx): an object file.
  const isObjectFile = Boolean(
    openFile?.plugin_uuid && openFile?.modes?.includes("FORM")
  );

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
  // Preferred view; the one shown may fall back (see resolveHistoryView).
  const [viewPref, setViewPref] = useState<HistoryViewMode>(() =>
    readHistoryView(window.localStorage)
  );
  const [commitTexts, setCommitTexts] = useState<CommitTexts | null>(null);
  // Content awaiting the "replace unsaved changes?" confirmation.
  const [pendingRestore, setPendingRestore] = useState<{
    fileId: string;
    hash: string;
    content: string;
  } | null>(null);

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

  const changeView = (mode: HistoryViewMode) => {
    setViewPref(mode);
    writeHistoryView(window.localStorage, mode);
  };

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
    const key = commitDiffKey(fileId, selection, originalPath, modifiedPath);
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
        setCommitTexts({ key, original, modified });
        setDiffError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        // Clear the stale diff; key stays unset so a later visit retries.
        showDiff(`${key}\0error`, "", "", language);
        setCommitTexts(null);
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

  // --- View mode (Text / Fields) --------------------------------------------
  // Both sides of the selected diff as text; undefined while loading / none.
  // The live side is deferred so per-keystroke re-parsing never blocks typing.
  const deferredLive = useDeferredValue(liveContent);
  const fieldSides =
    selection === WORKTREE
      ? head === undefined
        ? undefined
        : { original: head, modified: deferredLive }
      : selection && fileId && originalPath && modifiedPath &&
          commitTexts?.key ===
            commitDiffKey(fileId, selection, originalPath, modifiedPath)
        ? { original: commitTexts.original, modified: commitTexts.modified }
        : undefined;
  const fieldDiff = useFieldDiff({
    enabled: visible && viewPref === "fields",
    isObjectFile,
    yamlSchema,
    sides: fieldSides,
  });
  // The selected revision itself (the commit's version / the live content);
  // undefined while loading, null when the file is absent at that commit.
  // WORKTREE needs no HEAD read for this (fieldSides waits for HEAD).
  const revisionText =
    selection === WORKTREE ? deferredLive : fieldSides?.modified;
  const previewKind = previewKindFor(openFile?.modes, products.length);
  const view = resolveHistoryView(viewPref, {
    fields: {
      supported: fieldDiff.supported,
      unavailableReason: fieldDiff.unavailableReason
        ? `${fieldDiff.unavailableReason} — showing text diff`
        : undefined,
    },
    preview: {
      supported: previewKind !== undefined,
      unavailableReason:
        revisionText === null
          ? "The file did not exist at this commit — showing text diff"
          : undefined,
    },
  });
  const viewOptions: HistoryViewOption[] = [
    { mode: "text", label: "Text", title: "Line diff of the file" },
    {
      mode: "fields",
      label: "Fields",
      disabled: !fieldDiff.supported,
      title: fieldDiff.supported
        ? "Field-level changes of the object"
        : "Only available for model objects",
    },
    {
      mode: "preview",
      label: "Preview",
      disabled: previewKind === undefined,
      title:
        previewKind === undefined
          ? "Only available for products, canvases, diagrams and markdown"
          : "This version rendered like the file's own view",
    },
  ];

  // --- Restore this version -------------------------------------------------
  const restore =
    diffError && selection !== WORKTREE
      ? { enabled: false, title: "Could not load this version" }
      : restoreState({
          selection,
          revision: selection === WORKTREE ? undefined : revisionText,
          liveContent,
        });

  const requestRestore = () => {
    if (!restore.enabled || !fileId || !selection || typeof revisionText !== "string")
      return;
    const request = { fileId, hash: selection, content: revisionText };
    if (isDirty) setPendingRestore(request);
    else restoreRevisionContent(request.fileId, request.content);
  };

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
      <HistoryToolbar
        viewSwitch={
          <HistoryViewSwitch
            options={viewOptions}
            value={viewPref}
            onChange={changeView}
          />
        }
        labelTitle={view.note ? `${diffLabel}\n${view.note}` : diffLabel}
        label={
          diffError ? (
            `Could not load diff: ${diffError}`
          ) : diffLoading ? (
            "Loading diff…"
          ) : view.note ? (
            <span className="text-amber-700 dark:text-amber-400">{view.note}</span>
          ) : (
            diffLabel
          )
        }
        controls={
          view.mode === "text" && (
            <button
              type="button"
              onClick={toggleSideBySide}
              className="flex items-center gap-1 rounded px-1.5 h-[20px] hover:bg-accent hover:text-accent-foreground shrink-0"
              title={
                sideBySide ? "Switch to inline diff" : "Switch to side-by-side diff"
              }
            >
              {sideBySide ? (
                <Columns className="h-[13px] w-[13px]" />
              ) : (
                <AlignJustify className="h-[13px] w-[13px]" />
              )}
              {sideBySide ? "Side by side" : "Inline"}
            </button>
          )
        }
        actions={
          hasEntries && (
            <button
              type="button"
              onClick={requestRestore}
              disabled={!restore.enabled}
              aria-label="Restore this version"
              title={restore.title}
              className="flex items-center gap-1 rounded px-1.5 h-[20px] enabled:hover:bg-accent enabled:hover:text-accent-foreground disabled:opacity-40 disabled:cursor-default shrink-0"
            >
              <RotateCcw className="h-[13px] w-[13px]" />
              Restore this version
            </button>
          )
        }
      />
      {view.mode === "preview" &&
        previewKind &&
        (diffError && selection !== WORKTREE ? (
          <div className="flex-1 px-3 py-4 text-xs text-muted-foreground">
            Could not load this revision.
          </div>
        ) : !selection ? (
          <div className="flex-1 px-3 py-4 text-xs text-muted-foreground">
            Select an entry to preview it.
          </div>
        ) : (
          <HistoryPreview
            kind={previewKind}
            // null (absent) never gets here: resolveHistoryView falls back.
            text={revisionText ?? undefined}
            isDark={isDark}
            active={visible}
            products={products}
            activeProductName={openFile?.activeProductName}
          />
        ))}
      {view.mode === "fields" && (
        <FieldDiffView
          changes={fieldDiff.changes}
          placeholder={
            diffError || (selection === WORKTREE && listError)
              ? "Could not load this revision."
              : selection
                ? "Loading…"
                : "Select an entry to see its field changes."
          }
        />
      )}
      {/* Kept mounted (hidden) in other modes so the diff isn't recreated. */}
      <div
        ref={containerRef}
        className={`flex-1 overflow-hidden ${view.mode === "text" ? "" : "hidden"}`}
      />
      <RestoreConfirmDialog
        open={pendingRestore !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRestore(null);
        }}
        revision={pendingRestore?.hash.slice(0, 7) ?? ""}
        onConfirm={() => {
          if (pendingRestore) {
            restoreRevisionContent(pendingRestore.fileId, pendingRestore.content);
          }
        }}
      />
    </div>
  );
}

export default GitHistoryEditor;
