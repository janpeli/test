import EditorForm from "./editor-form";
import { EditorFormErrorBoundary } from "./editor-form-error-boundary";
import { EditorFormSectionNav } from "./layout/editor-form-section-nav";
import { useAppSelector, useAppSelectorWithParams } from "@/hooks/hooks";
import {
  selectEditedFiles,
  selectOpenFileId,
  selectFileScrollPositions,
} from "@/API/editor-api/editor-api.selectors";
import { selectSchemaByFileId } from "@/API/project-api/project-api.selectors";
import { switchFileView, toggleFileView, updateFileScrollPos } from "@/API/editor-api/editor-api";
import { hasConflictMarkers } from "@/API/editor-api/conflict-markers.core";
import { Button } from "@/components/ui/button";
import { FileWarning, GitMerge } from "lucide-react";
import { getFormSectionTabs } from "../utilities";
import { cn } from "@/lib/utils";
import React, { useContext, useEffect, useRef, useCallback, useMemo } from "react";
import { EditorLayoutContext } from "../editor-layout";
import { ScrollPosition } from "@/API/editor-api/editor-api.slice";

type ContainerScrolPositions = {
  [fileId: string]: ScrollPosition;
};

type EditorFormPanelsProps = {
  editorIdx: number;
};

/**
 * Shown in place of the form while the file contains git conflict markers
 * ("conflict"), or while its form is stale because the content (reloaded from
 * disk / saved from SOURCE) is not valid YAML ("invalid").
 */
function FormBlockedNotice({
  fileId,
  sourceShown,
  reason,
}: {
  fileId: string;
  sourceShown: boolean;
  reason: "conflict" | "invalid";
}) {
  const narrow = useContext(EditorLayoutContext).narrow;
  const Icon = reason === "conflict" ? GitMerge : FileWarning;
  return (
    <div
      role="alert"
      data-form-conflict={reason === "conflict" ? "" : undefined}
      data-form-stale={reason === "invalid" ? "" : undefined}
      className="m-4 flex flex-col items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm"
    >
      <div className="flex items-center gap-1.5 font-medium">
        <Icon className="h-4 w-4 shrink-0" />
        {reason === "conflict"
          ? "This file has merge conflicts — resolve them in SOURCE"
          : "This file is not valid YAML — fix it in SOURCE"}
      </div>
      <div className="text-xs text-muted-foreground">
        {reason === "conflict" ? (
          <>The form is shown again once no conflict markers (&lt;&lt;&lt;&lt;&lt;&lt;&lt; ======= &gt;&gt;&gt;&gt;&gt;&gt;&gt;) remain.</>
        ) : (
          <>The form is shown again once the content parses.</>
        )}
      </div>
      {(narrow || !sourceShown) && (
        <Button
          size="sm"
          variant="outline"
          className="h-6 px-2 text-xs"
          onClick={() =>
            narrow ? switchFileView(fileId, "SOURCE") : toggleFileView(fileId, "SOURCE")
          }
        >
          Open SOURCE
        </Button>
      )}
    </div>
  );
}

const EditorFormPanels = React.memo(function EditorFormPanels(
  props: EditorFormPanelsProps
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const currentFileIdRef = useRef<string | undefined>(undefined);
  const isRestoringScrollRef = useRef(false);
  const containerScrollPositionsRef = useRef<ContainerScrolPositions>({});

  const editedFiles = useAppSelectorWithParams(selectEditedFiles, {
    editorIdx: props.editorIdx,
  });

  const openFileID = useAppSelectorWithParams(selectOpenFileId, {
    editorIdx: props.editorIdx,
  });

  // Per-file external-sync counters, folded into each EditorForm's key so an
  // external write to editorForms (SOURCE->FORM sync, undo/redo) remounts the
  // form — the only way to refresh fields that snapshot their value at mount
  // (TagField/ComboboxField). Bumped only on external writes, so it never
  // interrupts typing.
  const formSyncVersions = useAppSelector((state) => state.formSync);

  const scrollPositions = useAppSelectorWithParams(selectFileScrollPositions, {
    editorIdx: props.editorIdx,
  });
  const scrollPosition = scrollPositions?.["FORM"];

  // The section nav is only meaningful for an actual FORM file. Gate it the same
  // way the EditorForm map below is gated, so SOURCE-only files (.sql/.md/…) do
  // not trigger a schema parse (which would surface a spurious "Form schema is
  // empty" error). Tabs are derived here once, side-effect-free, and handed to
  // the nav as a prop so it stays presentational and the schema is not parsed in
  // two places.
  const activeFile = editedFiles?.find((file) => file.id === openFileID);
  const isFormFile = Boolean(
    activeFile?.plugin_uuid && activeFile?.modes?.includes("FORM")
  );
  const yamlSchema = useAppSelectorWithParams(selectSchemaByFileId, {
    fileId: openFileID ?? "",
  });
  const sectionTabs = useMemo(
    () => (isFormFile ? getFormSectionTabs(yamlSchema) : []),
    [isFormFile, yamlSchema]
  );

  // Restore scroll position
  const restoreScrollPosition = useCallback(() => {
    if (containerRef.current && scrollPosition && openFileID) {
      isRestoringScrollRef.current = true;
      // Use requestAnimationFrame to ensure DOM is ready
      requestAnimationFrame(() => {
        if (
          containerRef.current &&
          (containerRef.current.scrollTop !== scrollPosition.scrollTop ||
            containerRef.current.scrollLeft !== scrollPosition.scrollLeft)
        ) {
          containerRef.current.scrollTop = scrollPosition.scrollTop;
          containerRef.current.scrollLeft = scrollPosition.scrollLeft;
        }
        isRestoringScrollRef.current = false;
      });
    }
  }, [scrollPosition, openFileID]);

  // Handle file switching
  useEffect(() => {
    // Save scroll position of previous file immediately (no debounce)
    if (
      currentFileIdRef.current &&
      currentFileIdRef.current !== openFileID &&
      !isRestoringScrollRef.current
    ) {
      const oldFileId = currentFileIdRef.current;
      const containerScrollPositions =
        containerScrollPositionsRef.current[oldFileId];
      // Check if containerScrollPositions exists before accessing properties
      if (containerScrollPositions && oldFileId) {
        const scrollTop = containerScrollPositions.scrollTop;
        const scrollLeft = containerScrollPositions.scrollLeft;
        updateFileScrollPos(oldFileId, "FORM", {
          scrollTop,
          scrollLeft,
        });
      }
    }

    // Update current file reference
    currentFileIdRef.current = openFileID;

    // Restore scroll position for new file
    if (openFileID && scrollPosition) {
      restoreScrollPosition();
    }
  }, [openFileID, restoreScrollPosition, scrollPosition]);

  // keeping always actual scroll walues for given fileID
  useEffect(() => {
    const container = containerRef.current;
    const containerScrollPositions = containerScrollPositionsRef.current;
    if (!container) return;
    // initialise container scrollpositin if it does not exists already
    if (openFileID && !containerScrollPositions[openFileID]) {
      containerScrollPositions[openFileID] = {
        scrollTop: 0,
        scrollLeft: 0,
      };
    }

    const handleScroll = () => {
      if (!isRestoringScrollRef.current && openFileID) {
        containerScrollPositions[openFileID].scrollTop = container.scrollTop;
        containerScrollPositions[openFileID].scrollLeft = container.scrollLeft;
      }
    };

    container.addEventListener("scroll", handleScroll, { passive: true });

    return () => {
      container.removeEventListener("scroll", handleScroll);
    };
  }, [openFileID]);

  return (
    <div className="flex flex-1 flex-col min-h-0">
      {openFileID && sectionTabs.length > 0 && (
        <EditorFormSectionNav
          key={openFileID}
          tabs={sectionTabs}
          scrollerRef={containerRef}
        />
      )}
      <div ref={containerRef} className="flex-1 overflow-auto min-h-0 bg-editor">
        {editedFiles?.map(
          (file) =>
            file.plugin_uuid &&
            file.modes?.includes("FORM") && (
              <div
                key={file.id}
                className={cn(
                  openFileID === file.id ? "flex flex-col" : "hidden"
                )}
              >
                {/* Guard before the form (and its YAML parse) mounts: a
                    conflicted file can't be represented as a form. Once the
                    markers are resolved in SOURCE the form mounts again and
                    reads the resolved content. */}
                {hasConflictMarkers(file.content) || file.formStale ? (
                  <FormBlockedNotice
                    fileId={file.id}
                    sourceShown={file.activeViews.includes("SOURCE")}
                    reason={
                      hasConflictMarkers(file.content) ? "conflict" : "invalid"
                    }
                  />
                ) : (
                  <EditorFormErrorBoundary
                    key={file.id}
                    resetKey={formSyncVersions[file.id] ?? 0}
                  >
                    <EditorForm
                      key={`${file.id}:${formSyncVersions[file.id] ?? 0}`}
                      editorIdx={props.editorIdx}
                      fileId={file.id}
                    />
                  </EditorFormErrorBoundary>
                )}
              </div>
            )
        )}
      </div>
    </div>
  );
});

EditorFormPanels.displayName = "EditorFormPanels";
export default EditorFormPanels;
