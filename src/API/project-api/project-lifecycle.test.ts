// Session restore through the real openProject/restoreTabs and reducers; only
// the GUI-side modules and the IPC bridge are faked.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/store", async () => {
  const { configureStore } = await import("@reduxjs/toolkit");
  const { editorAPISlice } = await import("../editor-api/editor-api.slice");
  const { projectAPISlice } = await import("./project-api.slice");
  return {
    store: configureStore({
      reducer: {
        editorAPI: editorAPISlice.reducer,
        projectAPI: projectAPISlice.reducer,
      },
    }),
  };
});
vi.mock("@/lib/canvas/canvas-view-store", () => ({ clearCanvasView: vi.fn() }));
vi.mock("../editor-api/editor-api", () => ({
  createEditedFile: (id: string, name: string, content: string) => ({
    id, name, content, plugin_uuid: "", sufix: "", activeViews: ["SOURCE"],
  }),
  showSourceIfConflicted: vi.fn(),
}));
vi.mock("../GUI-api/status-panel-api", () => ({
  addErrorMessage: vi.fn(),
  addOutputMessage: vi.fn(),
}));
vi.mock("../GUI-api/modal-api", () => ({ confirmLeaveProject: vi.fn() }));
vi.mock("../git-api/git-api", () => ({
  clearGitInfo: vi.fn(),
  refreshGitInfo: vi.fn(),
}));
vi.mock("../search-api/search-api", () => ({ clearSearch: vi.fn() }));
vi.mock("../GUI-api/active-context.slice", () => ({
  clearActiveContext: () => ({ type: "noop" }),
}));

import { store } from "@/app/store";
import {
  addEditedFile,
  removeEditedFile,
  type EditedFile,
} from "../editor-api/editor-api.slice";
import { showSourceIfConflicted } from "../editor-api/editor-api";
import { refreshGitInfo } from "../git-api/git-api";
import { confirmLeaveProject } from "../GUI-api/modal-api";
import { addErrorMessage } from "../GUI-api/status-panel-api";
import { closeProject, openProject, restoreLastProject } from "./project-lifecycle";

const storage = new Map<string, string>();
const ids = ["a1", "a2", "b1", "x"];
const getPlugins = vi.fn();
const getFileContent = vi.fn();

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const folder = () => store.getState().projectAPI.folderPath;
const tabs = () =>
  store.getState().editorAPI.editors.flatMap((e) => e.editedFiles.map((f) => f.id));
const saved = (f: string) =>
  (JSON.parse(storage.get(`open-tabs:${f}`) ?? "[]") as { tabs: { id: string }[] }[])
    .flatMap((e) => e.tabs.map((t) => t.id));
const save = (f: string, ...t: string[]) =>
  storage.set(
    `open-tabs:${f}`,
    JSON.stringify([{ tabs: t.map((id) => ({ id, views: ["SOURCE"] })), openId: t[0], active: true }])
  );
const open = (id: string, extra: Partial<EditedFile> = {}) =>
  store.dispatch(
    addEditedFile({ id, name: id, content: "", plugin_uuid: "", sufix: "", activeViews: ["SOURCE"], ...extra })
  );

beforeEach(async () => {
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
  vi.stubGlobal("window", {
    localStorage,
    project: {
      getProjectStructure: async () => ({
        id: "", name: "", isFolder: true,
        children: ids.map((id) => ({ id, name: id, isFolder: false, sufix: "", children: [] })),
      }),
      getProjectName: async (f: string) => {
        if (f === "/bad") throw new Error("ENOENT");
        return f;
      },
      getPlugins,
      getFileContent,
    },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  getPlugins.mockReset().mockResolvedValue([]);
  getFileContent.mockReset().mockResolvedValue({ content: "", mtimeMs: 1 });
  vi.mocked(confirmLeaveProject).mockReset().mockResolvedValue(true);
  vi.mocked(refreshGitInfo).mockReset().mockResolvedValue();
  vi.mocked(showSourceIfConflicted).mockReset();
  vi.mocked(addErrorMessage).mockReset();
  await closeProject();
  storage.clear();
});

describe("superseded opens", () => {
  const startSlowRestoreOfA = () => {
    const slow = deferred<never[]>();
    getPlugins.mockImplementation((f: string) => (f === "/A" ? slow.promise : Promise.resolve([])));
    storage.set("last-project-folder", "/A");
    return { slow, done: restoreLastProject() };
  };

  it.each(["finishes", "fails"])("keeps the user's project when the restore %s late", async (how) => {
    const { slow, done } = startSlowRestoreOfA();
    await flush();
    await openProject("/B");
    open("b1");
    if (how === "finishes") slow.resolve([]);
    else slow.reject(new Error("gone"));
    await done;
    expect(folder()).toBe("/B");
    expect(tabs()).toEqual(["b1"]);
    expect(storage.get("last-project-folder")).toBe("/B");
  });

  it.each(["fails", "is cancelled"])(
    "still restores the project and its tabs when a newer open %s",
    async (how) => {
      save("/A", "a1");
      const { slow, done } = startSlowRestoreOfA();
      await flush();
      if (how === "fails") await openProject("/bad");
      else {
        vi.mocked(confirmLeaveProject).mockResolvedValueOnce(false);
        await openProject("/B");
      }
      slow.resolve([]);
      await done;
      expect(folder()).toBe("/A");
      expect(tabs()).toEqual(["a1"]);
      // Tracked: later changes are remembered.
      open("a2");
      expect(saved("/A")).toEqual(["a1", "a2"]);
    }
  );

  it("does not open a project closed while loading", async () => {
    const { slow, done } = startSlowRestoreOfA();
    await flush();
    await closeProject();
    slow.resolve([]);
    await done;
    expect(folder()).toBeNull();
  });
});

it("remembers the last project when an open fails", async () => {
  await openProject("/A");
  await openProject("/bad");
  expect(storage.get("last-project-folder")).toBe("/A");
});

describe("restoring a last project that fails", () => {
  it("forgets it when it is gone", async () => {
    storage.set("last-project-folder", "/bad");
    await restoreLastProject();
    expect(storage.has("last-project-folder")).toBe(false);
    expect(addErrorMessage).toHaveBeenCalledWith(expect.stringContaining("ENOENT"), "warning");
  });

  it("keeps it when it may only be unavailable for now", async () => {
    getPlugins.mockRejectedValue(new Error("EACCES: permission denied"));
    storage.set("last-project-folder", "/A");
    await restoreLastProject();
    expect(storage.get("last-project-folder")).toBe("/A");
    expect(addErrorMessage).toHaveBeenCalledWith(expect.stringContaining("EACCES"), "error");
  });
});

it("merges restored tabs with a file opened during the restore", async () => {
  save("/A", "a1", "a2");
  const slow = deferred<{ content: string; mtimeMs: number }>();
  getFileContent.mockReturnValue(slow.promise);
  const done = openProject("/A");
  await flush();
  expect(folder()).toBe("/A");
  open("x");
  slow.resolve({ content: "", mtimeMs: 1 });
  await done;
  expect(tabs()).toEqual(["a1", "a2", "x"]);
  expect(store.getState().editorAPI.editors[0].openFileId).toBe("x");
  expect(saved("/A")).toEqual(["a1", "a2", "x"]);
});

describe("switching projects", () => {
  beforeEach(async () => {
    save("/B", "b1");
    await openProject("/A");
    open("a1", { isDirty: true });
    vi.mocked(confirmLeaveProject).mockClear();
  });

  it("stays in the project, with its tabs, when cancelled", async () => {
    vi.mocked(confirmLeaveProject).mockResolvedValue(false);
    await openProject("/B");
    expect(folder()).toBe("/A");
    expect(tabs()).toEqual(["a1"]);
    expect(store.getState().projectAPI.loading).toBe(false);
    expect(storage.get("last-project-folder")).toBe("/A");
  });

  it("asks while the old project is still open, then closes all its tabs", async () => {
    vi.mocked(confirmLeaveProject).mockImplementation(async () => {
      expect(folder()).toBe("/A");
      return true;
    });
    await openProject("/B");
    expect(confirmLeaveProject).toHaveBeenCalledOnce();
    expect(tabs()).toEqual(["b1"]);
    expect(saved("/A")).toEqual(["a1"]);
    expect(saved("/B")).toEqual(["b1"]);
  });

  it("does not ask when reopening the same project", async () => {
    await openProject("/A");
    expect(confirmLeaveProject).not.toHaveBeenCalled();
    expect(tabs()).toEqual(["a1"]);
  });

  it("keeps the open project when the other one fails to open", async () => {
    await openProject("/bad");
    expect(folder()).toBe("/A");
    expect(tabs()).toEqual(["a1"]);
  });
});

describe("tabs that can't be read", () => {
  const failing = (message: string, ...failed: string[]) =>
    getFileContent.mockImplementation(async ({ filePath }: { filePath: string }) => {
      if (failed.includes(filePath)) throw new Error(message);
      return { content: "", mtimeMs: 1 };
    });

  it("stay remembered and are reported", async () => {
    save("/A", "a1", "a2");
    failing("EIO: i/o error", "a1");
    await openProject("/A");
    expect(tabs()).toEqual(["a2"]);
    expect(saved("/A")).toEqual(["a2", "a1"]);
    expect(addErrorMessage).toHaveBeenCalledWith(expect.stringContaining('"a1"'), "warning");
    // Opened by hand, then closed: forgotten like any other tab.
    open("a1");
    store.dispatch(removeEditedFile("a1"));
    expect(saved("/A")).toEqual(["a2"]);
  });

  it("stay remembered when none could be read", async () => {
    save("/A", "a1", "a2");
    failing("EBUSY", "a1", "a2");
    await openProject("/A");
    expect(saved("/A")).toEqual(["a1", "a2"]);
  });

  it("are forgotten when the file is gone", async () => {
    save("/A", "a1", "a2");
    failing("ENOENT: no such file or directory", "a1");
    await openProject("/A");
    expect(saved("/A")).toEqual(["a2"]);
    expect(addErrorMessage).not.toHaveBeenCalled();
  });
});

it("reads git info before checking restored files for conflicts", async () => {
  save("/A", "a1");
  getFileContent.mockResolvedValue({
    content: "<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n",
    mtimeMs: 1,
  });
  vi.mocked(refreshGitInfo).mockImplementation(async () => {
    expect(showSourceIfConflicted).not.toHaveBeenCalled();
  });
  await openProject("/A");
  expect(refreshGitInfo).toHaveBeenCalledOnce();
  expect(showSourceIfConflicted).toHaveBeenCalledWith("a1");
});

it("falls back to the other restored pane when the active one is closed", async () => {
  storage.set(
    "open-tabs:/A",
    JSON.stringify([
      { tabs: [{ id: "a1", views: ["SOURCE"] }], openId: "a1" },
      { tabs: [{ id: "a2", views: ["SOURCE"] }], openId: "a2", active: true },
    ])
  );
  await openProject("/A");
  store.dispatch(removeEditedFile("a2"));
  const { editors, activeEditorIdx } = store.getState().editorAPI;
  expect(editors).toHaveLength(1);
  expect(activeEditorIdx).toBe(editors[0].editorIdx);
});

describe("closing the project", () => {
  beforeEach(async () => {
    await openProject("/A");
    open("a1", { isDirty: true });
  });

  it("keeps it open when cancelled", async () => {
    vi.mocked(confirmLeaveProject).mockResolvedValue(false);
    expect(await closeProject()).toBe(false);
    expect(folder()).toBe("/A");
    expect(tabs()).toEqual(["a1"]);
    expect(storage.get("last-project-folder")).toBe("/A");
  });

  it("closes it once confirmed", async () => {
    expect(await closeProject()).toBe(true);
    expect(folder()).toBeNull();
    expect(tabs()).toEqual([]);
  });
});
