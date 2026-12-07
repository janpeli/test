import { describe, expect, it } from "vitest";
import { syncEnablement, type SyncInfo } from "./sync-actions.core";

const base: SyncInfo = {
  branch: "main",
  tracking: "origin/main",
  ahead: 0,
  behind: 0,
  remotes: [{ name: "origin" }],
  hasCommits: true,
  mergeInProgress: false,
  upstreamGone: false,
};

describe("syncEnablement", () => {
  it("disables everything while busy", () => {
    const e = syncEnablement({ ...base, ahead: 1, behind: 1 }, true);
    expect(Object.values(e).every((x) => !x.enabled)).toBe(true);
  });

  it("in sync: fetch only", () => {
    const e = syncEnablement(base, false);
    expect(e.fetch.enabled).toBe(true);
    expect(e.pull.enabled).toBe(false);
    expect(e.push.enabled).toBe(false);
    expect(e.push.title).toMatch(/Nothing to push/);
  });

  it("ahead enables push, behind enables pull", () => {
    expect(syncEnablement({ ...base, ahead: 2 }, false).push.enabled).toBe(true);
    expect(syncEnablement({ ...base, behind: 1 }, false).pull.enabled).toBe(true);
  });

  it("diverged: pull enabled, push refused until pulled", () => {
    const e = syncEnablement({ ...base, ahead: 1, behind: 1 }, false);
    expect(e.pull.enabled).toBe(true);
    expect(e.push.enabled).toBe(false);
    expect(e.push.title).toMatch(/pull first/);
  });

  it("no upstream: push sets upstream, pull disabled", () => {
    const e = syncEnablement({ ...base, tracking: null }, false);
    expect(e.push.enabled).toBe(true);
    expect(e.push.title).toMatch(/set its upstream/);
    expect(e.pull.enabled).toBe(false);
  });

  it("upstream gone: push re-creates it, pull disabled", () => {
    const e = syncEnablement({ ...base, upstreamGone: true, behind: 3 }, false);
    expect(e.push.enabled).toBe(true);
    expect(e.pull.enabled).toBe(false);
  });

  it("no remote: fetch / push disabled", () => {
    const e = syncEnablement({ ...base, remotes: [], tracking: null }, false);
    expect(e.fetch.enabled).toBe(false);
    expect(e.push.enabled).toBe(false);
  });

  it("unborn branch: no push, create (and switch) allowed", () => {
    const e = syncEnablement({ ...base, tracking: null, hasCommits: false }, false);
    expect(e.push.enabled).toBe(false);
    expect(e.createBranch.enabled).toBe(true);
  });

  it("no upstream with several remotes: push disabled (main can't pick one)", () => {
    const e = syncEnablement({ ...base, tracking: null, remotes: [{ name: "origin" }, { name: "fork" }] }, false);
    expect(e.push.enabled).toBe(false);
    expect(e.push.title).toMatch(/several remotes/);
  });

  it("detached HEAD: no pull / push", () => {
    const e = syncEnablement({ ...base, branch: null, ahead: 1, behind: 1 }, false);
    expect(e.pull.enabled).toBe(false);
    expect(e.push.enabled).toBe(false);
    expect(e.switchBranch.enabled).toBe(true);
  });

  it("merge in progress blocks pull / push / switch", () => {
    const e = syncEnablement({ ...base, mergeInProgress: true, ahead: 1, behind: 1 }, false);
    expect(e.pull.enabled).toBe(false);
    expect(e.push.enabled).toBe(false);
    expect(e.switchBranch.enabled).toBe(false);
    expect(e.fetch.enabled).toBe(true);
    expect(e.createBranch.enabled).toBe(true);
    expect(e.createBranch.title).toMatch(/not possible during a merge/);
  });

  it("no upstream, several remotes, none named origin: fetch disabled", () => {
    const remotes = [{ name: "upstream" }, { name: "fork" }];
    const e = syncEnablement({ ...base, tracking: null, remotes }, false);
    expect(e.fetch.enabled).toBe(false);
    expect(e.fetch.title).toMatch(/several remotes/);
    // With an upstream main uses its remote.
    expect(syncEnablement({ ...base, remotes }, false).fetch.enabled).toBe(true);
    // "origin" among several is picked.
    const withOrigin = [{ name: "fork" }, { name: "origin" }];
    expect(syncEnablement({ ...base, tracking: null, remotes: withOrigin }, false).fetch.enabled).toBe(true);
  });
});
