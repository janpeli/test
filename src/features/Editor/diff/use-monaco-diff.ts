import { useCallback, useEffect, useRef, useState } from "react";
import * as monaco from "monaco-editor";
import { useAppSelector } from "@/hooks/hooks";
import { selectEditorFontSize } from "@/API/GUI-api/editor-font-size.slice";
import { minimalReplace } from "../git-history/git-history.core";

export type DiffModels = {
  original: monaco.editor.ITextModel;
  modified: monaco.editor.ITextModel;
};

const FONT_FAMILY =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

/** Updates a model to `text` with one minimal edit (keeps the diff's scroll). */
export function applyInPlace(model: monaco.editor.ITextModel, text: string) {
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
 * A read-only Monaco diff editor mounted into `containerRef`, shared by the
 * HISTORY and COMPARE panes. Follows the app theme (MutationObserver on the
 * `dark` class) and editor font size. Created once on mount with
 * `initialOptions`; later option changes go through `diffRef.current
 * .updateOptions`.
 *
 * `showDiff(key, original, modified, langs)` swaps in a fresh model pair and
 * disposes the previous one; `shownKeyRef` holds the key of the diff shown so
 * callers can skip recreating an identical diff. For live updates, patch the
 * models in `modelsRef` with `applyInPlace`.
 */
export function useMonacoDiff(
  initialOptions: monaco.editor.IDiffEditorConstructionOptions = {}
) {
  const fontSize = useAppSelector(selectEditorFontSize);
  const containerRef = useRef<HTMLDivElement>(null);
  const diffRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const modelsRef = useRef<DiffModels | null>(null);
  // Identity of the diff currently shown.
  const shownKeyRef = useRef<string | null>(null);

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
      // Honour the toolbar toggle even in a narrow split pane.
      useInlineViewWhenSpaceIsLimited: false,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontSize,
      fontFamily: FONT_FAMILY,
      fontLigatures: true,
      ...initialOptions,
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
    // Runs once on mount; options are initial values only — live changes go
    // through updateOptions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Swaps in fresh models for a new diff and disposes the previous pair. */
  const showDiff = useCallback(
    (
      key: string,
      original: string,
      modified: string,
      originalLanguage: string,
      modifiedLanguage: string = originalLanguage
    ) => {
      const editor = diffRef.current;
      if (!editor) return;
      const prev = modelsRef.current;
      const next: DiffModels = {
        original: monaco.editor.createModel(original, originalLanguage),
        modified: monaco.editor.createModel(modified, modifiedLanguage),
      };
      editor.setModel(next);
      modelsRef.current = next;
      shownKeyRef.current = key;
      prev?.original.dispose();
      prev?.modified.dispose();
    },
    []
  );

  return { containerRef, diffRef, modelsRef, shownKeyRef, showDiff, isDark };
}
