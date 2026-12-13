import { describe, expect, it } from "vitest";
import type { EditedFile, EditorApiState } from "./editor-api.slice";
import {
  mergeEditors,
  parseTabs,
  snapshotTabs,
  withUnreadTabs,
} from "./open-tabs.core";

const file = (id: string, extra: Partial<EditedFile> = {}): EditedFile => ({
  id,
  name: id,
  content: "secret content",
  plugin_uuid: "",
  sufix: "",
  activeViews: ["SOURCE"],
  ...extra,
});

const state = (files: EditedFile[], openFileId?: string): EditorApiState => ({
  editors: [{ editorIdx: 7, editedFiles: files, openFileId, openFileHistory: [] }],
  activeEditorIdx: 7,
  openEditorHistory: [7],
});

describe("open tabs", () => {
  it("round-trips order, active tab, views, pane sizes and product", () => {
    const s = state(
      [
        file("b", { activeViews: ["FORM", "PRODUCT"], paneSizes: { FORM: 2 }, activeProductName: "DDL" }),
        file("a"),
      ],
      "a"
    );
    expect(parseTabs(JSON.stringify(snapshotTabs(s)))).toEqual([
      {
        tabs: [
          { id: "b", views: ["FORM", "PRODUCT"], paneSizes: { FORM: 2 }, product: "DDL" },
          { id: "a", views: ["SOURCE"] },
        ],
        openId: "a",
        active: true,
      },
    ]);
  });

  it("does not store file content", () => {
    expect(JSON.stringify(snapshotTabs(state([file("a")], "a")))).not.toContain("secret");
  });

  it("skips never-saved files and the COMPARE view", () => {
    const s = state(
      [file("new", { isNew: true }), file("a", { activeViews: ["SOURCE", "COMPARE"] })],
      "new"
    );
    const [editor] = snapshotTabs(s);
    expect(editor.tabs.map((t) => [t.id, t.views])).toEqual([["a", ["SOURCE"]]]);
    expect(editor.openId).toBeUndefined();
    expect(snapshotTabs(state([file("new", { isNew: true })]))).toEqual([]);
  });

  it("tolerates missing or malformed data", () => {
    expect(parseTabs(null)).toEqual([]);
    expect(parseTabs("{oops")).toEqual([]);
    expect(parseTabs('{"a":1}')).toEqual([]);
    expect(parseTabs('[null,{"tabs":[{"id":1}]},{"tabs":"x"}]')).toEqual([]);
  });

  it("drops duplicate ids", () => {
    const tab = { id: "a", views: [] };
    expect(parseTabs(JSON.stringify([{ tabs: [tab, tab] }, { tabs: [tab] }]))).toEqual([
      { tabs: [tab] },
    ]);
  });
});

describe("mergeEditors", () => {
  const pane = (editorIdx: number, ids: string[], openFileId = ids[0]) => ({
    editorIdx,
    editedFiles: ids.map((id) => file(id)),
    openFileId,
    openFileHistory: [openFileId],
  });
  const shape = (s: ReturnType<typeof mergeEditors>) =>
    s.editors.map((e) => [e.editorIdx, e.editedFiles.map((f) => f.id), e.openFileId]);

  it("uses the restored editors when nothing is open", () => {
    const merged = mergeEditors(
      { editors: [] },
      { editors: [pane(1, ["a"]), pane(2, ["b"])], activeEditorIdx: 2 }
    );
    expect(shape(merged)).toEqual([[1, ["a"], "a"], [2, ["b"], "b"]]);
    expect(merged.activeEditorIdx).toBe(2);
  });

  it("keeps the open pane, its focus and its copy of a file", () => {
    const open = pane(9, ["x", "b"]);
    open.editedFiles[1].content = "edited";
    const merged = mergeEditors(
      { editors: [open], activeEditorIdx: 9 },
      {
        editors: [pane(1, ["a"]), pane(2, ["b", "c"]), pane(3, ["x"])],
        activeEditorIdx: 2,
      }
    );
    expect(shape(merged)).toEqual([[1, ["a"], "a"], [9, ["c", "x", "b"], "x"]]);
    expect(merged.activeEditorIdx).toBe(9);
    expect(merged.editors[1].editedFiles[2].content).toBe("edited");
  });
});

describe("withUnreadTabs", () => {
  const tab = (id: string) => ({ id, views: [] });

  it("adds unread tabs to their pane, or the last one left", () => {
    const result = withUnreadTabs(
      [{ tabs: [tab("a")] }, { tabs: [tab("b")] }],
      [{ tab: tab("x"), pane: 0 }, { tab: tab("y"), pane: 5 }]
    );
    expect(result.map((e) => e.tabs.map((t) => t.id))).toEqual([["a", "x"], ["b", "y"]]);
  });

  it("keeps unread tabs when nothing could be opened", () => {
    expect(withUnreadTabs([], [{ tab: tab("x"), pane: 1 }, { tab: tab("y"), pane: 1 }])).toEqual([
      { tabs: [tab("x"), tab("y")] },
    ]);
  });
});
