// The switch-project prompt, with the real modal slice; everything else faked.
import { beforeEach, describe, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ dirty: ["a", "b"] }));

vi.mock("@/app/store", async () => {
  const { configureStore } = await import("@reduxjs/toolkit");
  const { modalSlice } = await import("./modal.slice");
  return {
    store: configureStore({
      reducer: {
        modalAPI: modalSlice.reducer,
        editorAPI: () => ({
          editors: [{ editedFiles: files.dirty.map((id) => ({ id, isDirty: true })) }],
        }),
      },
      middleware: (getDefault) =>
        getDefault({ serializableCheck: false, immutableCheck: false }),
    }),
  };
});
vi.mock("../project-api/project-api", () => ({}));
vi.mock("./status-panel-api", () => ({ addErrorMessage: vi.fn() }));
vi.mock("../editor-api/editor-api", () => ({
  clearPendingClose: vi.fn(),
  hasUnsavedChanges: vi.fn(),
  overwriteEditedFile: vi.fn(),
  saveEditedFile: vi.fn(),
}));

import { store } from "@/app/store";
import { addErrorMessage } from "./status-panel-api";
import {
  hasUnsavedChanges,
  overwriteEditedFile,
  saveEditedFile,
} from "../editor-api/editor-api";
import { openModal } from "./modal.slice";
import {
  closeModals,
  confirmLeaveProject,
  getLeaveReasons,
  discardAndSwitchProject,
  openCloseUnsavedModal,
  openFileConflictModal,
  overwriteFromConflictModal,
  saveAllAndSwitchProject,
} from "./modal-api";

const modal = () => store.getState().modalAPI;

beforeEach(() => {
  vi.mocked(hasUnsavedChanges).mockReturnValue(true);
  vi.mocked(saveEditedFile).mockReset().mockResolvedValue(true);
  vi.mocked(overwriteEditedFile).mockReset().mockResolvedValue(true);
  vi.mocked(addErrorMessage).mockReset();
  closeModals();
});

it("does not ask without unsaved changes", async () => {
  vi.mocked(hasUnsavedChanges).mockReturnValue(false);
  expect(await confirmLeaveProject()).toBe(true);
  expect(modal().isOpen).toBe(false);
});

it("asks about running terminals even without unsaved changes", async () => {
  vi.mocked(hasUnsavedChanges).mockReturnValue(false);
  const leave = confirmLeaveProject(["claude"]);
  expect(modal()).toMatchObject({ isOpen: true, type: "switch-project" });
  expect(getLeaveReasons()).toEqual({ unsaved: false, busyTerminals: ["claude"] });
  discardAndSwitchProject();
  expect(await leave).toBe(true);
});

it("dismissing the modal cancels", async () => {
  const leave = confirmLeaveProject();
  expect(modal()).toMatchObject({ isOpen: true, type: "switch-project" });
  closeModals();
  expect(await leave).toBe(false);
});

it("leaves without saving on Don't save", async () => {
  const leave = confirmLeaveProject();
  discardAndSwitchProject();
  expect(await leave).toBe(true);
  expect(saveEditedFile).not.toHaveBeenCalled();
  expect(modal().isOpen).toBe(false);
});

it("saves every file, then leaves", async () => {
  const leave = confirmLeaveProject();
  await saveAllAndSwitchProject();
  expect(await leave).toBe(true);
  expect(vi.mocked(saveEditedFile).mock.calls).toEqual([["a"], ["b"]]);
});

it.each(["fails", "throws"])("cancels when a save %s", async (how) => {
  if (how === "fails") vi.mocked(saveEditedFile).mockResolvedValue(false);
  else vi.mocked(saveEditedFile).mockRejectedValue(new Error("EACCES"));
  const leave = confirmLeaveProject();
  await saveAllAndSwitchProject();
  expect(await leave).toBe(false);
  expect(saveEditedFile).toHaveBeenCalledOnce();
  expect(modal().isOpen).toBe(false);
});

describe("a save conflict during Save all", () => {
  beforeEach(() => {
    vi.mocked(saveEditedFile).mockImplementation(async (id) => {
      if (id !== "a") return true;
      openFileConflictModal(id);
      return false;
    });
  });
  const start = async () => {
    let settled: boolean | undefined;
    const leave = confirmLeaveProject().then((v) => (settled = v));
    const saving = saveAllAndSwitchProject();
    await new Promise((r) => setTimeout(r, 0));
    expect(modal()).toMatchObject({ isOpen: true, type: "file-conflict", id: "a" });
    expect(settled).toBeUndefined();
    return { leave, saving };
  };

  it("saves the rest and leaves once overwritten", async () => {
    const { leave, saving } = await start();
    await overwriteFromConflictModal();
    await saving;
    expect(await leave).toBe(true);
    expect(overwriteEditedFile).toHaveBeenCalledWith("a");
    expect(vi.mocked(saveEditedFile).mock.calls).toEqual([["a"], ["b"]]);
    expect(modal().isOpen).toBe(false);
  });

  it.each(["cancelled", "overwrite fails"])("stays, and says so, when %s", async (how) => {
    const { leave, saving } = await start();
    if (how === "cancelled") closeModals();
    else {
      vi.mocked(overwriteEditedFile).mockResolvedValue(false);
      await overwriteFromConflictModal();
    }
    await saving;
    expect(await leave).toBe(false);
    expect(saveEditedFile).toHaveBeenCalledOnce();
    expect(addErrorMessage).toHaveBeenCalledWith(
      expect.stringContaining("2 files still unsaved"),
      "warning"
    );
  });
});

describe("refuses while another flow is in progress", () => {
  it.each([
    ["close-unsaved", () => openCloseUnsavedModal("a")],
    ["file-conflict", () => openFileConflictModal("a")],
    ["unsaved-changes", () => store.dispatch(openModal({ type: "unsaved-changes" }))],
  ])("%s", async (type, show) => {
    show();
    expect(await confirmLeaveProject()).toBe(false);
    expect(modal()).toMatchObject({ isOpen: true, type });
  });

  it("does not ask without unsaved changes either", async () => {
    vi.mocked(hasUnsavedChanges).mockReturnValue(false);
    openCloseUnsavedModal("a");
    expect(await confirmLeaveProject()).toBe(false);
  });

  it("a second prompt, leaving the first one (and its Save all) working", async () => {
    let release!: (ok: boolean) => void;
    vi.mocked(saveEditedFile).mockImplementationOnce(
      () => new Promise((r) => (release = r))
    );
    const first = confirmLeaveProject();
    const { id } = modal();
    const saving = saveAllAndSwitchProject();
    expect(await confirmLeaveProject()).toBe(false);
    expect(modal()).toMatchObject({ type: "switch-project", id });
    release(true);
    await saving;
    expect(await first).toBe(true);
  });

  it("gives each prompt its own modal id", async () => {
    const first = confirmLeaveProject();
    const { id } = modal();
    discardAndSwitchProject();
    await first;
    const second = confirmLeaveProject();
    expect(modal().id).not.toBe(id);
    discardAndSwitchProject();
    await second;
  });
});
