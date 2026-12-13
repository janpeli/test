// Pure (de)serialization of the open tabs, remembered per project folder.
// Only types are imported, so this is testable without the store.
import type { EditorApiState, EditorModeType, EditorState } from "./editor-api.slice";

interface EditorLayout {
  editors: EditorState[];
  activeEditorIdx?: number;
}

export interface SavedTab {
  id: string;
  views: EditorModeType[];
  paneSizes?: Partial<Record<EditorModeType, number>>;
  product?: string;
}

export interface SavedEditor {
  tabs: SavedTab[];
  openId?: string;
  active?: boolean;
}

export const openTabsKey = (folder: string) => `open-tabs:${folder}`;

/**
 * The part of the editor state worth remembering. Never-saved files are left
 * out (nothing on disk to reopen), as is the COMPARE view (its target is not
 * remembered).
 */
export function snapshotTabs(state: EditorApiState): SavedEditor[] {
  return state.editors
    .map((editor): SavedEditor => {
      const files = editor.editedFiles.filter((f) => !f.isNew);
      return {
        tabs: files.map((f) => ({
          id: f.id,
          views: f.activeViews.filter((v) => v !== "COMPARE"),
          paneSizes: f.paneSizes,
          product: f.activeProductName,
        })),
        openId: files.some((f) => f.id === editor.openFileId)
          ? editor.openFileId
          : undefined,
        active: editor.editorIdx === state.activeEditorIdx || undefined,
      };
    })
    .filter((editor) => editor.tabs.length > 0);
}

/** Parses a stored snapshot; anything malformed is dropped. */
export function parseTabs(json: string | null): SavedEditor[] {
  if (!json) return [];
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  return (data as Partial<SavedEditor>[])
    .filter((e) => Array.isArray(e?.tabs))
    .map((e) => ({
      ...e,
      tabs: e.tabs!.filter((t) => {
        if (typeof t?.id !== "string" || !Array.isArray(t.views)) return false;
        // A file can be open in one tab only.
        if (seen.has(t.id)) return false;
        seen.add(t.id);
        return true;
      }),
    }))
    .filter((e) => e.tabs.length > 0);
}

/**
 * Adds restored editors to the ones already open. Open tabs win: their panes
 * keep their identity, focus and (possibly edited) content, and a restored
 * copy of an open file is dropped. The restored active pane's tabs go in front
 * of those in the open active pane; other restored panes are added around it.
 */
export function mergeEditors(
  open: EditorLayout,
  restored: EditorLayout
): EditorLayout {
  if (open.editors.length === 0)
    return {
      editors: restored.editors,
      activeEditorIdx:
        restored.activeEditorIdx ?? restored.editors[0]?.editorIdx,
    };

  const openIds = new Set(
    open.editors.flatMap((e) => e.editedFiles.map((f) => f.id))
  );
  const host =
    open.editors.find((e) => e.editorIdx === open.activeEditorIdx) ??
    open.editors[0];
  const mainIdx = Math.max(
    0,
    restored.editors.findIndex((e) => e.editorIdx === restored.activeEditorIdx)
  );

  const before: EditorState[] = [];
  const after: EditorState[] = [];
  let mergedHost = host;
  restored.editors.forEach((editor, i) => {
    const files = editor.editedFiles.filter((f) => !openIds.has(f.id));
    if (files.length === 0) return;
    const history = editor.openFileHistory.filter((id) => !openIds.has(id));
    if (i === mainIdx) {
      mergedHost = {
        ...host,
        editedFiles: [...files, ...host.editedFiles],
        openFileHistory: [...history, ...host.openFileHistory],
      };
      return;
    }
    (i < mainIdx ? before : after).push({
      ...editor,
      editedFiles: files,
      openFileId: files.some((f) => f.id === editor.openFileId)
        ? editor.openFileId
        : files[0].id,
      openFileHistory: history,
    });
  });

  return {
    editors: open.editors.flatMap((e) =>
      e === host ? [...before, mergedHost, ...after] : [e]
    ),
    activeEditorIdx: host.editorIdx,
  };
}

/** A remembered tab that could not be read, and the saved pane it was in. */
export interface UnreadTab {
  tab: SavedTab;
  pane: number;
}

/** Adds tabs that failed to reopen to a snapshot, so they stay remembered. */
export function withUnreadTabs(
  editors: SavedEditor[],
  unread: UnreadTab[]
): SavedEditor[] {
  const result = editors.map((e) => ({ ...e, tabs: [...e.tabs] }));
  for (const { tab, pane } of unread) {
    if (result.length === 0) result.push({ tabs: [tab] });
    else result[Math.min(pane, result.length - 1)].tabs.push(tab);
  }
  return result;
}
