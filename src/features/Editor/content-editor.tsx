import Breadcrumbs from "./breadcrumbs";
import ContentEditorMenubar from "./content-editor-menubar";
import React, { useMemo, useRef } from "react";
import MonacoEditor from "./monaco-editor/monaco-editor";
import EditorFormPanels from "./editor-form/editor-form-panels";
import MarkdownEditor from "./markdown-editor/markdown-editor";
import CanvasEditor from "./canvas-editor/canvas-editor";
import DrawioEditor from "./drawio-editor/drawio-editor";
import DbmlEditor from "./dbml-editor/dbml-editor";
import ProductEditor from "./product-editor/product-editor";
import GitHistoryEditor from "./git-history/git-history-editor";
import CompareEditor from "./compare/compare-editor";
import { VerticalResizeHandle } from "@/components/ui/vertical-resize-handle";
import { useVerticalSplit } from "./hooks/useVerticalSplit";
import { useAppSelectorWithParams } from "@/hooks/hooks";
import { EditorModeType } from "@/API/editor-api/editor-api.slice";
import {
  selectOpenFile,
  selectOpenFileActiveViews,
  selectOpenFilePaneSizes,
} from "@/API/editor-api/editor-api.selectors";
import { displayedViews } from "@/lib/pane-layout.core";
import { EditorLayoutContext, useNarrowWidth } from "./editor-layout";

type ContentEditorParams = {
  editorIdx: number;
};

// Fixed left-to-right order of the panes in the DOM. activeViews order can
// differ (e.g. after toggling views off then on), so DOM order is the single
// source of truth for which panes are adjacent and where handles sit.
const DOM_ORDER: readonly EditorModeType[] = [
  "SOURCE",
  "FORM",
  "MARKDOWN",
  "CANVAS",
  "DRAWIO",
  "DBML",
  "PRODUCT",
  "HISTORY",
  "COMPARE",
] as const;

const ContentEditor = React.memo(function ContentEditor({
  editorIdx,
}: ContentEditorParams) {
  const openFile = useAppSelectorWithParams(selectOpenFile, { editorIdx });
  const activeViews =
    useAppSelectorWithParams(selectOpenFileActiveViews, { editorIdx }) ?? [];
  const paneSizes =
    useAppSelectorWithParams(selectOpenFilePaneSizes, { editorIdx }) ?? {};

  // When the editor area is too narrow for a split, only the most recently
  // opened view is displayed; `activeViews` itself is kept, so widening the
  // window restores the split.
  const rootRef = useRef<HTMLDivElement>(null);
  const narrow = useNarrowWidth(rootRef);
  const shownViews = displayedViews(activeViews, narrow);
  const layout = useMemo(() => ({ narrow }), [narrow]);
  const visibleViews = DOM_ORDER.filter((v) => shownViews.includes(v));

  const { containerRef, handleMouseDown, resetGap } = useVerticalSplit(
    openFile?.id,
    visibleViews,
    paneSizes,
  );

  // Visible panes share the row by flex-grow weight (default 1); hidden panes
  // stay mounted at zero width to preserve their editor/scroll state.
  const getPaneStyle = (view: EditorModeType): React.CSSProperties => {
    if (!shownViews.includes(view)) {
      return { width: 0, overflow: "hidden", flex: "none" };
    }
    return { flexGrow: paneSizes[view] ?? 1, flexBasis: 0, minWidth: 0 };
  };

  // COMPARE hosts a Monaco diff editor, so mount it lazily: only once this file
  // has had COMPARE active (or a compare target). It then stays mounted
  // (sticky, like the other panes) so toggling it keeps its state. The ref is
  // keyed by file id so switching files in this slot drops it again.
  const compareMountedFor = useRef<string | undefined>(undefined);
  if (openFile && (activeViews.includes("COMPARE") || openFile.compareTarget)) {
    compareMountedFor.current = openFile.id;
  }
  const compareMounted =
    !!openFile && compareMountedFor.current === openFile.id;

  const paneContent: Record<EditorModeType, React.ReactNode> = {
    SOURCE: <MonacoEditor editorIdx={editorIdx} />,
    FORM: <EditorFormPanels editorIdx={editorIdx} />,
    MARKDOWN: <MarkdownEditor editorIdx={editorIdx} />,
    CANVAS: <CanvasEditor editorIdx={editorIdx} />,
    DRAWIO: <DrawioEditor editorIdx={editorIdx} />,
    DBML: <DbmlEditor editorIdx={editorIdx} />,
    PRODUCT: <ProductEditor editorIdx={editorIdx} />,
    HISTORY: <GitHistoryEditor editorIdx={editorIdx} />,
    COMPARE: compareMounted ? <CompareEditor editorIdx={editorIdx} /> : null,
  };

  return (
    <EditorLayoutContext.Provider value={layout}>
      <div
        ref={rootRef}
        className="bg-background flex-1 flex flex-col overflow-hidden"
      >
        <ContentEditorMenubar editorIdx={editorIdx} />
        <Breadcrumbs editorIdx={editorIdx} />

        <div
          ref={containerRef}
          className="flex-1 flex flex-row overflow-hidden"
        >
          {DOM_ORDER.map((view) => {
            const isVisible = shownViews.includes(view);
            // Insert a handle before every visible pane except the first, so one
            // handle sits between each adjacent pair of visible panes.
            const visibleIdx = visibleViews.indexOf(view);
            const prevVisible =
              visibleIdx > 0 ? visibleViews[visibleIdx - 1] : undefined;

            return (
              <React.Fragment key={view}>
                {isVisible && prevVisible && (
                  <VerticalResizeHandle
                    onMouseDown={handleMouseDown(prevVisible, view)}
                    onDoubleClick={() => resetGap(prevVisible, view)}
                  />
                )}
                <div
                  className="flex flex-col overflow-hidden"
                  style={getPaneStyle(view)}
                  aria-hidden={!isVisible}
                >
                  {paneContent[view]}
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </EditorLayoutContext.Provider>
  );
});

ContentEditor.displayName = "ContentEditor";
export default ContentEditor;
