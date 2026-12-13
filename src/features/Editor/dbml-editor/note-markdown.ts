import MarkdownIt from "markdown-it";

// Renderer for DBML sticky-note bodies. Raw HTML stays off (same as the
// MARKDOWN pane), so a note can't inject markup into the app; `breaks` keeps
// the author's line breaks, which is how short legend-style notes are written.
const md = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: true });

export function renderNoteMarkdown(content: string): string {
  return md.render(content);
}
