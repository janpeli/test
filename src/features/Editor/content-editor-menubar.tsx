import {
  switchFileView,
  saveEditedFile,
  setActiveProduct,
  toggleFileView,
} from "@/API/editor-api/editor-api";
import {
  selectOpenFile,
  selectOpenFileActiveProduct,
  selectOpenFileCanvasConfig,
  selectOpenFileContent,
  selectOpenFileProducts,
} from "@/API/editor-api/editor-api.selectors";
import { EditorModeType } from "@/API/editor-api/editor-api.slice";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { selectAllOpenFileIds } from "@/API/editor-api/editor-api.selectors";
import { shallowEqual } from "react-redux";
import { selectCompareSelection } from "@/API/editor-api/compare.slice";
import {
  closeCompare,
  compareFiles,
  compareWithClipboard,
  compareWithSaved,
  compareWithSelected,
  selectForCompare,
} from "@/API/editor-api/compare-api";
import {
  baseName,
  canCompareWithSelected,
} from "./compare/compare.core";
import { useAppSelector, useAppSelectorWithParams } from "@/hooks/hooks";
import { useContext } from "react";
import { EditorLayoutContext, useDisplayedViews } from "./editor-layout";
import { isConflictedFile } from "@/API/editor-api/conflict-markers.core";
import {
  ChevronDown,
  GitCommitHorizontal,
  GitCompare,
  GitMerge,
  History,
  ImageDown,
  Save,
} from "lucide-react";
import { selectGitInfo } from "@/API/git-api/git-api.selectors";
import { toggleBlame } from "@/API/blame-api/blame-api";
import { useFileBlame } from "@/API/blame-api/use-file-blame";
import { cn } from "@/lib/utils";
import { useState } from "react";
import ModalExportCanvas from "@/features/Modals/modal-export-canvas";
import ModalExportDbml from "@/features/Modals/modal-export-dbml";
import { setCanvasConfig } from "@/lib/canvas/canvas-frontmatter";

// Mermaid `layout` config values this app exposes, persisted into the canvas
// file's own frontmatter (see mermaid-frontmatter.core.ts). `undefined`
// clears the key — Mermaid's implicit default (dagre) applies.
const LAYOUT_OPTIONS: { value: string | undefined; label: string }[] = [
  { value: undefined, label: "Dagre" },
  { value: "elk", label: "ELK — Layered" },
  { value: "elk.stress", label: "ELK — Stress" },
  { value: "elk.force", label: "ELK — Force" },
  { value: "elk.mrtree", label: "ELK — Tree" },
  { value: "elk.sporeOverlap", label: "ELK — Overlap Removal" },
];

// Mermaid `theme` config values. `undefined` ("Auto") clears the key so the
// canvas keeps following the app's light/dark mode, same as today.
const THEME_OPTIONS: { value: string | undefined; label: string }[] = [
  { value: undefined, label: "Auto" },
  { value: "default", label: "Default" },
  { value: "dark", label: "Dark" },
  { value: "forest", label: "Forest" },
  { value: "neutral", label: "Neutral" },
  { value: "base", label: "Base" },
  { value: "neo", label: "Neo" },
  { value: "neo-dark", label: "Neo Dark" },
  { value: "redux", label: "Redux" },
  { value: "redux-color", label: "Redux Color" },
  { value: "redux-dark", label: "Redux Dark" },
  { value: "redux-dark-color", label: "Redux Dark Color" },
];

type ContentEditorMenubarProps = {
  editorIdx: number;
};

function ContentEditorMenubar({ editorIdx }: ContentEditorMenubarProps) {
  const openFile = useAppSelectorWithParams(selectOpenFile, { editorIdx });
  // The views actually on screen: in a narrow editor only one is displayed,
  // and the toggles then switch between views instead of adding panes.
  const activeViews = useDisplayedViews(editorIdx);
  const { narrow } = useContext(EditorLayoutContext);
  const products = useAppSelectorWithParams(selectOpenFileProducts, {
    editorIdx,
  });
  const activeProduct = useAppSelectorWithParams(selectOpenFileActiveProduct, {
    editorIdx,
  });
  const content = useAppSelectorWithParams(selectOpenFileContent, {
    editorIdx,
  });
  const canvasConfig = useAppSelectorWithParams(selectOpenFileCanvasConfig, {
    editorIdx,
  });

  // Blame toggle: per file, only inside a git repo.
  const gitInfo = useAppSelector(selectGitInfo);
  const isRepo = gitInfo?.isRepo === true;
  const blame = useFileBlame(openFile?.id, content);
  const blameTitle = !blame.enabled
    ? "Show who last changed each line / field"
    : blame.error
      ? `Blame failed: ${blame.error}`
      : blame.stale
        ? "Blame shows the saved file and is out of date with your edits — save to refresh"
        : "Hide blame";

  // Git conflict markers in the content: flag it, and offer a jump to SOURCE
  // (FORM shows a conflict notice instead of the form meanwhile).
  const conflicted =
    !!openFile &&
    isConflictedFile(content, openFile.modes, openFile.id, gitInfo?.conflicted);

  // Compare menu: other open files (any editor pane) as quick targets.
  // Ids only (not the editors array): content edits replace `editors`, and
  // shallowEqual keeps this menubar from re-rendering on every keystroke.
  const allOpenFileIds = useAppSelector(selectAllOpenFileIds, shallowEqual);
  const compareSelection = useAppSelector(selectCompareSelection);
  const otherOpenFiles = allOpenFileIds.filter((id) => id !== openFile?.id);
  const compareActive = activeViews.includes("COMPARE");

  const [exportOpen, setExportOpen] = useState(false);
  const [dbmlExportOpen, setDbmlExportOpen] = useState(false);
  const canvasActive = activeViews.includes("CANVAS");
  const dbmlActive = activeViews.includes("DBML");

  const activeLayoutLabel =
    LAYOUT_OPTIONS.find((o) => o.value === canvasConfig.layout)?.label ??
    canvasConfig.layout ??
    "Dagre";
  const activeThemeLabel =
    THEME_OPTIONS.find((o) => o.value === canvasConfig.theme)?.label ??
    canvasConfig.theme ??
    "Auto";

  // PRODUCT is one mode backing N products, so it gets its own button group
  // (one toggle per product) rather than a single toggle.
  const availableModes: EditorModeType[] = (openFile?.modes ?? []).filter(
    (mode) => mode !== "PRODUCT",
  );
  const hasProductMode = (openFile?.modes ?? []).includes("PRODUCT");
  const productActive = activeViews.includes("PRODUCT");

  // Wide: toggle the pane on/off. Narrow: show this view alone (re-clicking the
  // displayed one is a no-op — there must always be a view on screen).
  const handleToggle = (view: EditorModeType) => {
    if (!openFile) return;
    if (narrow) switchFileView(openFile.id, view);
    else toggleFileView(openFile.id, view);
  };

  // Selecting a product opens the pane on it; re-selecting the visible product
  // hides the pane (toggle parity with the other view buttons).
  const handleSelectProduct = (productName: string) => {
    if (!openFile) return;
    if (productActive && activeProduct?.name === productName) {
      handleToggle("PRODUCT");
      return;
    }
    setActiveProduct(openFile.id, productName);
    if (!productActive) handleToggle("PRODUCT");
  };

  // Segmented-control item styling shared by the view toggles.
  const segItem =
    "rounded-none border-0 border-l border-border first:border-l-0 shadow-none h-[21px] px-2.5 text-[10.5px] font-medium tracking-wide text-muted-foreground hover:bg-accent data-[state=on]:bg-primary data-[state=on]:text-primary-foreground";

  return (
    <div className="flex flex-row items-center justify-between h-[30px] border-b border-border bg-card px-2 gap-2">
      <div className="flex items-center gap-1.5 min-w-0">
        <div
          className="inline-flex shrink-0 items-stretch h-[21px] rounded-[5px] border border-border overflow-hidden"
          title={
            narrow
              ? "The editor is too narrow for a split — one view at a time. Widen the window to see views side by side."
              : undefined
          }
          data-narrow-layout={narrow || undefined}
        >
          {availableModes.map((mode) => (
            <Toggle
              key={mode}
              size="sm"
              className={segItem}
              pressed={activeViews.includes(mode)}
              onPressedChange={() => handleToggle(mode)}
            >
              {mode}
            </Toggle>
          ))}
        </div>

        {conflicted && openFile && (
          <Button
            variant="ghost"
            size="sm"
            aria-label="Merge conflicts"
            data-conflict-badge
            className="h-[21px] shrink-0 px-1.5 gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400"
            title="This file contains git conflict markers — resolve them in SOURCE"
            onClick={() => {
              if (!activeViews.includes("SOURCE")) handleToggle("SOURCE");
            }}
          >
            <GitMerge className="h-[13px] w-[13px]" />
            Conflicts
          </Button>
        )}

        {hasProductMode && products.length > 0 && (
          <div
            className="inline-flex min-w-0 items-stretch h-[21px] rounded-[5px] border border-border overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
            role="group"
            aria-label="Products"
          >
            {products.map((product) => (
              <Toggle
                key={product.name}
                size="sm"
                className={`${segItem} shrink-0 max-w-[160px] whitespace-nowrap`}
                title={`Product: ${product.name}`}
                pressed={productActive && activeProduct?.name === product.name}
                onPressedChange={() => handleSelectProduct(product.name)}
              >
                <span className="truncate">{product.name}</span>
              </Toggle>
            ))}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {openFile && isRepo && (
          <Toggle
            variant="outline"
            size="sm"
            aria-label="Toggle blame"
            data-blame-state={
              !blame.enabled
                ? "off"
                : blame.error
                  ? "error"
                  : blame.loading
                    ? "loading"
                    : blame.stale
                      ? "stale"
                      : "on"
            }
            className={cn(
              "h-[21px] px-2 text-[11px] gap-1 text-muted-foreground",
              blame.enabled && blame.error && "text-destructive",
              blame.enabled && blame.stale && "italic"
            )}
            title={blameTitle}
            pressed={blame.enabled}
            onPressedChange={() => toggleBlame(openFile.id)}
          >
            <GitCommitHorizontal className="h-[13px] w-[13px]" />
            Blame
            {blame.enabled && blame.stale && (
              <span className="text-[10px] opacity-80">(outdated)</span>
            )}
          </Toggle>
        )}

        {openFile && (
          <Toggle
            variant="outline"
            size="sm"
            className="h-[21px] px-2 text-[11px] gap-1 text-muted-foreground"
            title="Show git history for this file"
            pressed={activeViews.includes("HISTORY")}
            onPressedChange={() => handleToggle("HISTORY")}
          >
            <History className="h-[13px] w-[13px]" />
            History
          </Toggle>
        )}

        {openFile && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                aria-label="Compare"
                data-state={compareActive ? "on" : "off"}
                className={cn(
                  "h-[21px] px-2 text-[11px] gap-1 text-muted-foreground",
                  compareActive && "bg-accent text-accent-foreground"
                )}
                title="Compare this file with another file, its saved version or the clipboard"
              >
                <GitCompare className="h-[13px] w-[13px]" />
                Compare
                <ChevronDown className="h-[11px] w-[11px]" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-96 overflow-y-auto">
              <DropdownMenuItem
                disabled={!openFile.isDirty || openFile.isNew}
                onSelect={() => compareWithSaved(openFile.id)}
              >
                Compare with Saved
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => compareWithClipboard(openFile.id)}>
                Compare with Clipboard
              </DropdownMenuItem>
              {canCompareWithSelected(compareSelection, openFile.id) && (
                <DropdownMenuItem
                  onSelect={() => compareWithSelected(openFile.id)}
                  title={compareSelection}
                >
                  Compare with &apos;{baseName(compareSelection)}&apos;
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => selectForCompare(openFile.id)}>
                Select for Compare
              </DropdownMenuItem>
              {otherOpenFiles.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-[11px] text-muted-foreground">
                    Compare with open file
                  </DropdownMenuLabel>
                  {otherOpenFiles.map((id) => (
                    <DropdownMenuItem
                      key={id}
                      title={id}
                      onSelect={() => compareFiles(openFile.id, id)}
                    >
                      {baseName(id)}
                    </DropdownMenuItem>
                  ))}
                </>
              )}
              {compareActive && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => closeCompare(openFile.id)}>
                    Close Compare
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {canvasActive && openFile && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-[21px] px-2 gap-1 text-[11px] text-muted-foreground"
                title="Diagram layout engine"
              >
                Layout: {activeLayoutLabel}
                <ChevronDown className="h-[11px] w-[11px]" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="max-h-80 overflow-y-auto"
            >
              {LAYOUT_OPTIONS.map((option) => (
                <DropdownMenuCheckboxItem
                  key={option.label}
                  checked={canvasConfig.layout === option.value}
                  onSelect={(e) => {
                    e.preventDefault();
                    setCanvasConfig(openFile.id, { layout: option.value });
                  }}
                >
                  {option.label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {canvasActive && openFile && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-[21px] px-2 gap-1 text-[11px] text-muted-foreground"
                title="Diagram theme"
              >
                Theme: {activeThemeLabel}
                <ChevronDown className="h-[11px] w-[11px]" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="max-h-80 overflow-y-auto"
            >
              {THEME_OPTIONS.map((option) => (
                <DropdownMenuCheckboxItem
                  key={option.label}
                  checked={canvasConfig.theme === option.value}
                  onSelect={(e) => {
                    e.preventDefault();
                    setCanvasConfig(openFile.id, { theme: option.value });
                  }}
                >
                  {option.label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {canvasActive && openFile && (
          <Button
            variant="ghost"
            size="icon"
            className="h-[21px] w-[21px] text-muted-foreground"
            title="Export diagram"
            onClick={() => setExportOpen(true)}
          >
            <ImageDown className="h-[15px] w-[15px]" />
            <span className="sr-only">Export diagram</span>
          </Button>
        )}

        {dbmlActive && openFile && (
          <Button
            variant="ghost"
            size="icon"
            className="h-[21px] w-[21px] text-muted-foreground"
            title="Export diagram"
            onClick={() => setDbmlExportOpen(true)}
          >
            <ImageDown className="h-[15px] w-[15px]" />
            <span className="sr-only">Export diagram</span>
          </Button>
        )}

        <Button
          variant="ghost"
          size="icon"
          className="h-[21px] w-[21px] text-muted-foreground"
          title="Save file"
          disabled={!openFile}
          onClick={async () => {
            if (!openFile) return;
            await saveEditedFile(openFile.id);
          }}
        >
          <Save className="h-[15px] w-[15px]" />
          <span className="sr-only">Save file</span>
        </Button>
      </div>

      {openFile && (
        <ModalExportCanvas
          open={exportOpen}
          onOpenChange={setExportOpen}
          content={content ?? ""}
          fileName={openFile.name}
        />
      )}

      {openFile && (
        <ModalExportDbml
          open={dbmlExportOpen}
          onOpenChange={setDbmlExportOpen}
          content={content ?? ""}
          fileName={openFile.name}
          fileId={openFile.id}
        />
      )}
    </div>
  );
}

export default ContentEditorMenubar;
