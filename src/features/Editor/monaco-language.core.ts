/**
 * Monaco language id for a file, picked from its name's extension. Shared by
 * the SOURCE pane (monaco-editor.tsx) and the HISTORY diff editor so both
 * highlight a file the same way. Unknown extensions fall back to YAML — the
 * app's model files are YAML with plugin-specific suffixes.
 *
 * Dependency-free so it can be unit tested (monaco-language.core.test.ts).
 */
export function languageForFile(filename: string): string {
  const base = filename.split("/").pop() ?? filename;
  const dot = base.lastIndexOf(".");
  const extension = dot === -1 ? "" : base.slice(dot + 1).toLowerCase();
  switch (extension) {
    case "yaml":
    case "yml":
      return "yaml";
    case "json":
      return "json";
    case "js":
    case "jsx":
      return "javascript";
    case "ts":
    case "tsx":
      return "typescript";
    case "py":
      return "python";
    case "css":
      return "css";
    case "html":
      return "html";
    case "xml":
    case "drawio":
      return "xml";
    case "md":
    case "markdown":
      return "markdown";
    case "sql":
      return "sql";
    case "dbml":
      return "dbml";
    default:
      return "yaml";
  }
}
