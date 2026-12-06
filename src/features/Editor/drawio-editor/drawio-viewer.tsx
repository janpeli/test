import { useCallback, useEffect, useRef } from "react";
import {
  DRAWIO_EMPTY_DIAGRAM,
  buildDrawioUrl,
  holesToClipPath,
  isParsableXml,
  makeLoadAction,
  parseEmbedMessage,
} from "./drawio-embed.core";
import { useOverlayCover } from "./use-overlay-cover";

const RELOAD_DEBOUNCE_MS = 250;

const parseXml = (text: string) => {
  const doc = new DOMParser().parseFromString(text, "text/xml");
  return { hasError: !!doc.querySelector("parsererror") };
};

type DrawioViewerProps = {
  /** The diagram XML to show (not tied to any open file or the store). */
  xml: string;
  dark: boolean;
  /**
   * The viewer is on screen: enables the overlay cover. A hidden (zero-width)
   * viewer can't paint over anything, so it needn't observe the document.
   */
  active: boolean;
};

/**
 * Read-only drawio view of arbitrary XML — the HISTORY pane's Preview of a
 * `*.drawio` file as of a past revision. Boots the vendored webapp in its
 * chromeless lightbox mode (`buildDrawioUrl({ readOnly: true })`) and feeds it
 * through the same embed handshake as the editor (init → load), but with
 * autosave off and every message other than `init` ignored: nothing ever
 * flows back into the store, so it can't touch the open file.
 *
 * Like the DRAWIO pane's frames, this iframe is a cross-origin out-of-process
 * frame that paints above the app's portaled overlays regardless of z-index.
 * It therefore runs its own `useOverlayCover`: open menus/listboxes punch a
 * clip-path hole in it, an open dialog (e.g. the Restore confirmation)
 * visibility-hides it.
 */
function DrawioViewer({ xml, dark, active }: DrawioViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const readyRef = useRef(false);
  // The XML the viewer currently shows (or will show once booted).
  const shownRef = useRef<string | null>(null);
  const xmlRef = useRef(xml);
  xmlRef.current = xml;

  const { holes, hideAll } = useOverlayCover(containerRef, active);
  const clipPath = holesToClipPath(holes) ?? undefined;

  const load = useCallback((text: string) => {
    const doc = text.trim().length > 0 ? text : DRAWIO_EMPTY_DIAGRAM;
    shownRef.current = text;
    iframeRef.current?.contentWindow?.postMessage(makeLoadAction(doc, false), "*");
  }, []);

  // A theme flip swaps the iframe (key below): wait for the new boot's init.
  useEffect(() => {
    readyRef.current = false;
  }, [dark]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const msg = parseEmbedMessage(event.data);
      if (msg?.event !== "init") return;
      readyRef.current = true;
      load(xmlRef.current);
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [load]);

  // Another revision selected (or live WORKTREE content edited): reload,
  // debounced and skipped while the XML doesn't parse.
  useEffect(() => {
    if (!readyRef.current || shownRef.current === xml) return;
    const handle = window.setTimeout(() => {
      const latest = xmlRef.current;
      if (shownRef.current === latest) return;
      if (latest.trim().length > 0 && !isParsableXml(latest, parseXml)) return;
      load(latest);
    }, RELOAD_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [xml, load]);

  return (
    <div ref={containerRef} className="relative flex-1 overflow-hidden">
      <div
        // visibility (not display) keeps the frame alive and laid out.
        className={
          hideAll ? "absolute inset-0 invisible pointer-events-none" : "absolute inset-0"
        }
        style={hideAll ? undefined : { clipPath }}
        aria-hidden={hideAll}
      >
        <iframe
          key={dark ? "dark" : "light"}
          ref={iframeRef}
          src={buildDrawioUrl({ dark, readOnly: true })}
          title="Diagram preview"
          className="h-full w-full border-0"
        />
      </div>
    </div>
  );
}

export default DrawioViewer;
