import { useEffect, useMemo, useRef, useState } from "react";
import yaml from "yaml";
import type { ProductDefinition } from "electron/src/project";
import { renderDiagramSvg } from "@/lib/canvas/export-image";
import { renderProductText } from "@/lib/products/render-product";
import { MarkdownPreview } from "../markdown-editor/markdown-editor";
import DrawioViewer from "../drawio-editor/drawio-viewer";
import type { PreviewKind } from "./git-history.core";

const PRODUCT_DEBOUNCE_MS = 150;

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Placeholder({ children }: { children: string }) {
  return (
    <div className="flex-1 overflow-auto px-3 py-4 text-xs text-muted-foreground">
      {children}
    </div>
  );
}

/**
 * Mermaid canvas (`*.can.md`, `.mmd`, …) rendered through the shared
 * `renderDiagramSvg` (same `initMermaid` config as the CANVAS pane and the
 * export). Static and scrollable — no pan/zoom state to persist.
 */
function CanvasPreview({ source, isDark }: { source: string; isDark: boolean }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const token = ++seq.current;
    if (!source.trim()) {
      setSvg("");
      setError(null);
      return;
    }
    renderDiagramSvg(source, isDark)
      .then((out) => {
        if (seq.current !== token) return;
        setSvg(out);
        setError(null);
      })
      .catch((e) => {
        if (seq.current !== token) return;
        setSvg(null);
        setError(errorMessage(e));
      });
  }, [source, isDark]);

  if (error) {
    return (
      <div className="flex-1 overflow-auto px-3 py-4 text-sm text-red-400">
        Invalid diagram syntax
      </div>
    );
  }
  if (svg === null) return <Placeholder>Rendering diagram…</Placeholder>;
  if (svg === "") return <Placeholder>Empty diagram.</Placeholder>;
  return (
    <div className="flex-1 overflow-auto p-4">
      <div
        className="[&>svg]:max-w-full [&>svg]:h-auto"
        // Mermaid output (securityLevel as configured in initMermaid).
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    </div>
  );
}

/**
 * A product rendered against the object's data as of the revision. References
 * inside that data resolve against the *current* referenced objects (live
 * editor state / disk) — there is no historical lookup for them.
 */
function ProductPreview({
  source,
  products,
  initialProduct,
}: {
  source: string;
  products: readonly ProductDefinition[];
  initialProduct?: string;
}) {
  const [picked, setPicked] = useState(initialProduct);
  const product = products.find((p) => p.name === picked) ?? products[0];
  const template = product?.definition;

  const parsed = useMemo((): { data: object } | { error: string } => {
    try {
      const data: unknown = yaml.parse(source);
      return { data: data && typeof data === "object" ? data : {} };
    } catch (e) {
      return { error: errorMessage(e) };
    }
  }, [source]);

  const [output, setOutput] = useState<string | null>(null);

  useEffect(() => {
    if (template === undefined || "error" in parsed) return;
    let cancelled = false;
    // Debounced: WORKTREE previews follow the live content per keystroke.
    const handle = setTimeout(() => {
      renderProductText(template, parsed.data)
        .then((text) => {
          if (!cancelled) setOutput(text);
        })
        .catch((e) => {
          if (!cancelled) setOutput(`-- Product render error:\n-- ${errorMessage(e)}`);
        });
    }, PRODUCT_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [template, parsed]);

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {products.length > 1 && (
        <div
          role="radiogroup"
          aria-label="Product"
          className="flex items-center gap-1 px-3 h-[26px] border-b shrink-0 text-[11px] overflow-x-auto"
        >
          {products.map((p) => {
            const selected = p.name === product?.name;
            return (
              <button
                key={p.name}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setPicked(p.name)}
                className={`rounded px-1.5 h-[20px] shrink-0 ${
                  selected
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/50"
                }`}
              >
                {p.name}
              </button>
            );
          })}
        </div>
      )}
      {"error" in parsed ? (
        <Placeholder>{`This version is not valid YAML: ${parsed.error}`}</Placeholder>
      ) : output === null ? (
        <Placeholder>Rendering product…</Placeholder>
      ) : (
        <pre
          aria-label={product ? `${product.name} at this revision` : undefined}
          className="flex-1 overflow-auto m-0 px-3 py-2 text-xs font-mono whitespace-pre-wrap select-text"
        >
          {output}
        </pre>
      )}
    </div>
  );
}

type HistoryPreviewProps = {
  kind: PreviewKind;
  /** The file as of the selected revision; undefined = still loading. */
  text: string | undefined;
  isDark: boolean;
  /** The HISTORY pane is on screen (enables the drawio overlay cover). */
  active: boolean;
  products: readonly ProductDefinition[];
  activeProductName?: string;
};

/**
 * Preview mode of the HISTORY pane: the selected revision (the commit's
 * version, or the live content for "Uncommitted changes") rendered the way the
 * file's own view would show it. Read-only; nothing here writes to the store.
 */
export function HistoryPreview({
  kind,
  text,
  isDark,
  active,
  products,
  activeProductName,
}: HistoryPreviewProps) {
  if (text === undefined) return <Placeholder>Loading…</Placeholder>;
  switch (kind) {
    case "markdown":
      return (
        <div className="flex-1 flex flex-col overflow-hidden">
          <MarkdownPreview content={text} />
        </div>
      );
    case "canvas":
      return <CanvasPreview source={text} isDark={isDark} />;
    case "drawio":
      return <DrawioViewer xml={text} dark={isDark} active={active} />;
    case "product":
      return (
        <ProductPreview
          source={text}
          products={products}
          initialProduct={activeProductName}
        />
      );
  }
}
