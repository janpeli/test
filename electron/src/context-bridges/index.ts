import { ipcRenderer, contextBridge } from "electron";
import {
  METHOD_CHANNELS,
  EVENT_CHANNELS,
  type ProjectIpcContract,
  type ProjectEventContract,
  type ProjectApi,
} from "../project/ipc-contract";

// Build the exposed `window.project.*` object by looping over the single IPC
// contract: every method becomes a thin `ipcRenderer.invoke(channel, ...args)`
// wrapper. Adding/removing a channel in ipc-contract.ts updates this bridge
// automatically — no per-method boilerplate to keep in sync.
export function setupContextBridges() {
  const api = Object.fromEntries(
    Object.entries(METHOD_CHANNELS).map(([method, channel]) => [
      method,
      (...args: unknown[]) => ipcRenderer.invoke(channel, ...args),
    ]),
  ) as ProjectIpcContract;

  // Push events: `onX(cb)` subscribes and returns an unsubscribe function. The
  // IpcRendererEvent is not forwarded (it cannot cross the context bridge);
  // the payload arguments are.
  const events = Object.fromEntries(
    Object.entries(EVENT_CHANNELS).map(([name, channel]) => [
      name,
      (cb: (...args: unknown[]) => void) => {
        const listener = (_event: unknown, ...args: unknown[]) => cb(...args);
        ipcRenderer.on(channel, listener);
        return () => {
          ipcRenderer.removeListener(channel, listener);
        };
      },
    ]),
  ) as ProjectEventContract;

  contextBridge.exposeInMainWorld("project", { ...api, ...events } as ProjectApi);
}
