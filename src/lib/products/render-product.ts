import { resolveProductContext } from "./resolve-references";

/**
 * Renders a product template against an object's own data and returns the
 * text shown to the user: `$reference`/`$sub_reference` nodes are resolved
 * first (one level, see resolve-references.ts), then the template is rendered
 * in the main process (`window.project.renderProduct` — Nunjucks needs `eval`,
 * which the renderer CSP forbids). A render error becomes a SQL-comment style
 * message rather than a rejection, so callers can display it as-is.
 *
 * Shared by the PRODUCT pane (live data) and the HISTORY pane's Preview mode
 * (data as of a past revision).
 */
export async function renderProductText(
  template: string,
  data: object
): Promise<string> {
  const context = await resolveProductContext(data);
  const result = await window.project.renderProduct({ template, context });
  return result.error
    ? `-- Product render error:\n-- ${result.error}`
    : result.text ?? "";
}
