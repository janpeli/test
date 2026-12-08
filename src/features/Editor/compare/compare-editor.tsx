import { useEffect, useState } from "react";
import {
  AlignJustify,
  ArrowDown,
  ArrowUp,
  Columns,
  FoldVertical,
  RefreshCw,
  X,
} from "lucide-react";
import { useAppSelector, useAppSelectorWithParams } from "@/hooks/hooks";
import {
  selectAnyEditedFileById,
  selectOpenFile,
} from "@/API/editor-api/editor-api.selectors";
import { closeCompare } from "@/API/editor-api/compare-api";
import { useDisplayedViews } from "../editor-layout";
import { languageForFile } from "../monaco-language.core";
import { HistoryToolbar } from "../git-history/history-toolbar";
import {
  COMPARE_SIDE_BY_SIDE_KEY,
  readSideBySide,
  writeSideBySide,
} from "../git-history/git-history.core";
import { applyInPlace, useMonacoDiff } from "../diff/use-monaco-diff";
import {
  baseName,
  compareTargetLabel,
  differenceSummary,
  readIgnoreWhitespace,
  writeIgnoreWhitespace,
  type CompareTarget,
} from "./compare.core";

type CompareEditorProps = {
  editorIdx: number;
};

/** Text read from disk for the left side (keyed so stale reads are ignored). */
type DiskText = { key: string; text?: string; error?: string };

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Identity of a comparison: which file, against what. */
function targetKey(fileId: string, target: CompareTarget): string {
  switch (target.kind) {
    case "file":
      return `${fileId}\0file\0${target.fileId}`;
    case "saved":
      return `${fileId}\0saved`;
    case "text":
      return `${fileId}\0text\0${target.label}\0${target.text.length}`;
  }
}

/**
 * The left side of the diff; undefined = still loading (or nothing to compare).
 */
function resolveLeftText(p: {
  target: CompareTarget | undefined;
  isNew: boolean;
  isDirty: boolean;
  liveContent: string;
  otherLive: string | undefined;
  disk: DiskText | undefined;
}): string | undefined {
  const { target } = p;
  if (!target) return undefined;
  if (target.kind === "text") return target.text;
  if (target.kind === "saved") {
    if (p.isNew) return "";
    // A clean file *is* its saved version: don't wait for the post-save
    // re-read, which would briefly diff the old saved text vs the new one.
    if (!p.isDirty) return p.liveContent;
  }
  if (target.kind === "file" && p.otherLive !== undefined) return p.otherLive;
  return p.disk ? (p.disk.text ?? "") : undefined;
}

const iconButton =
  "flex items-center gap-1 rounded px-1.5 h-[20px] enabled:hover:bg-accent enabled:hover:text-accent-foreground disabled:opacity-40 disabled:cursor-default shrink-0";
const toggleButton = (on: boolean) =>
  `${iconButton} ${on ? "bg-accent text-accent-foreground" : ""}`;

/**
 * COMPARE pane: a read-only Monaco diff of the open file against
 * `EditedFile.compareTarget` (another file, its saved version, or captured
 * clipboard text). The right side is always the file's **live** content
 * (unsaved edits included), patched in place per keystroke. A `file` target
 * that is open in an editor is live too; otherwise it — and the `saved`
 * target — are read from disk while the pane is shown, re-read on Reload and
 * (for `saved`) after each save (`mtimeMs`). Never writes anything.
 */
function CompareEditor({ editorIdx }: CompareEditorProps) {
  const openFile = useAppSelectorWithParams(selectOpenFile, { editorIdx });
  const folderPath = useAppSelector((s) => s.projectAPI.folderPath);
  const fileId = openFile?.id;
  const target = openFile?.compareTarget;
  const liveContent = openFile?.content ?? "";
  const visible = useDisplayedViews(editorIdx).includes("COMPARE");

  // A `file` target open in some editor: follow its live content.
  const otherId = target?.kind === "file" ? target.fileId : "";
  const otherOpen = useAppSelector((s) =>
    otherId ? selectAnyEditedFileById(s, otherId) : undefined
  );
  const otherLive = otherOpen?.content;

  const [sideBySide, setSideBySide] = useState(() =>
    readSideBySide(window.localStorage, COMPARE_SIDE_BY_SIDE_KEY)
  );
  const [ignoreWs, setIgnoreWs] = useState(() =>
    readIgnoreWhitespace(window.localStorage)
  );
  const [collapse, setCollapse] = useState(false);
  const [diffCount, setDiffCount] = useState<number | undefined>(undefined);
  const [disk, setDisk] = useState<DiskText | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const { containerRef, diffRef, modelsRef, shownKeyRef, showDiff } =
    useMonacoDiff({
      renderSideBySide: sideBySide,
      ignoreTrimWhitespace: ignoreWs,
    });

  const key = fileId && target ? targetKey(fileId, target) : undefined;

  // --- Left side from disk (saved version / closed target file) -------------
  const readPath =
    !fileId || !target
      ? undefined
      : target.kind === "saved"
        ? openFile?.isNew
          ? undefined
          : fileId
        : target.kind === "file" && otherLive === undefined
          ? target.fileId
          : undefined;
  // Saved version changes on every save of this file.
  const savedStamp = target?.kind === "saved" ? openFile?.mtimeMs : undefined;

  // Drop the cached disk copy whenever nothing needs reading (target open
  // live, or no target) so a later close can never show a stale earlier read.
  useEffect(() => {
    if (!readPath) setDisk(null);
  }, [readPath]);

  useEffect(() => {
    if (!visible || !readPath || !folderPath || !key) return;
    let cancelled = false;
    window.project
      .getFileContent({ filePath: readPath, folderPath })
      .then(({ content }) => {
        if (!cancelled) setDisk({ key, text: content });
      })
      .catch((e) => {
        if (!cancelled) setDisk({ key, error: errorMessage(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [visible, readPath, folderPath, key, savedStamp, reloadTick]);

  const diskForKey =
    readPath && disk && disk.key === key ? disk : undefined;
  const leftText = resolveLeftText({
    target,
    isNew: !!openFile?.isNew,
    isDirty: !!openFile?.isDirty,
    liveContent,
    otherLive,
    disk: diskForKey,
  });
  const loadError = diskForKey?.error;

  // --- Models: recreate per comparison, patch in place otherwise ------------
  useEffect(() => {
    if (!visible || !fileId || !key || leftText === undefined) return;
    if (shownKeyRef.current !== key) {
      const language = languageForFile(fileId);
      const leftLanguage =
        target?.kind === "file" ? languageForFile(target.fileId) : language;
      setDiffCount(undefined);
      showDiff(key, leftText, liveContent, leftLanguage, language);
      return;
    }
    const models = modelsRef.current;
    if (!models) return;
    applyInPlace(models.original, leftText);
    applyInPlace(models.modified, liveContent);
  }, [visible, fileId, key, target, leftText, liveContent, showDiff, shownKeyRef, modelsRef]);

  // --- Difference count -----------------------------------------------------
  useEffect(() => {
    const editor = diffRef.current;
    if (!editor) return;
    const sub = editor.onDidUpdateDiff(() => {
      setDiffCount(editor.getLineChanges()?.length);
    });
    return () => sub.dispose();
  }, [diffRef]);

  // --- Toolbar --------------------------------------------------------------
  const toggleSideBySide = () => {
    const next = !sideBySide;
    setSideBySide(next);
    writeSideBySide(window.localStorage, next, COMPARE_SIDE_BY_SIDE_KEY);
    diffRef.current?.updateOptions({ renderSideBySide: next });
  };
  const toggleIgnoreWs = () => {
    const next = !ignoreWs;
    setIgnoreWs(next);
    writeIgnoreWhitespace(window.localStorage, next);
    diffRef.current?.updateOptions({ ignoreTrimWhitespace: next });
  };
  const toggleCollapse = () => {
    const next = !collapse;
    setCollapse(next);
    diffRef.current?.updateOptions({ hideUnchangedRegions: { enabled: next } });
  };
  const goTo = (where: "next" | "previous") => {
    diffRef.current?.goToDiff(where);
    diffRef.current?.getModifiedEditor().focus();
  };

  const canReload = readPath !== undefined;
  const leftLabel =
    target?.kind === "file" ? target.fileId : compareTargetLabel(target);
  const rightLabel = openFile
    ? `${baseName(openFile.id)}${openFile.isDirty ? " (unsaved edits)" : ""}`
    : "";
  const label = !target
    ? "Choose what to compare with from the Compare menu."
    : loadError
      ? `Could not read ${leftLabel}: ${loadError}`
      : leftText === undefined
        ? "Loading…"
        : `${leftLabel}  ↔  ${rightLabel}`;
  const summary = target && leftText !== undefined ? differenceSummary(diffCount) : "";

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-background">
      <HistoryToolbar
        label={label}
        labelTitle={typeof label === "string" ? label : undefined}
        controls={
          <>
            {summary && (
              <span className="shrink-0" data-compare-summary>
                {summary}
              </span>
            )}
            <button
              type="button"
              onClick={() => goTo("previous")}
              disabled={!diffCount}
              className={iconButton}
              aria-label="Previous difference"
              title="Previous difference (Shift+F7)"
            >
              <ArrowUp className="h-[13px] w-[13px]" />
            </button>
            <button
              type="button"
              onClick={() => goTo("next")}
              disabled={!diffCount}
              className={iconButton}
              aria-label="Next difference"
              title="Next difference (F7)"
            >
              <ArrowDown className="h-[13px] w-[13px]" />
            </button>
            <button
              type="button"
              onClick={toggleIgnoreWs}
              className={toggleButton(ignoreWs)}
              aria-pressed={ignoreWs}
              title="Ignore leading/trailing whitespace"
            >
              Ignore whitespace
            </button>
            <button
              type="button"
              onClick={toggleCollapse}
              className={toggleButton(collapse)}
              aria-pressed={collapse}
              title="Collapse unchanged regions"
            >
              <FoldVertical className="h-[13px] w-[13px]" />
            </button>
            <button
              type="button"
              onClick={toggleSideBySide}
              className={iconButton}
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
          </>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => setReloadTick((t) => t + 1)}
              disabled={!canReload}
              className={iconButton}
              aria-label="Reload from disk"
              title={
                canReload
                  ? "Re-read the left side from disk"
                  : "The left side is live — nothing to reload"
              }
            >
              <RefreshCw className="h-[13px] w-[13px]" />
            </button>
            <button
              type="button"
              onClick={() => fileId && closeCompare(fileId)}
              className={iconButton}
              aria-label="Close compare"
              title="Close compare"
            >
              <X className="h-[13px] w-[13px]" />
            </button>
          </>
        }
      />
      {/* Hidden while the left side loads or failed to load, so no stale or
          empty-side diff is shown under the toolbar's label. */}
      <div
        ref={containerRef}
        className={`flex-1 overflow-hidden ${target && (leftText === undefined || loadError) ? "invisible" : ""}`}
      />
    </div>
  );
}

export default CompareEditor;
