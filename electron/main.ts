import { app, BrowserWindow, net, protocol, shell, type WebContents } from "electron";
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import installExtension, {
  REDUX_DEVTOOLS,
  REACT_DEVELOPER_TOOLS,
} from "electron-devtools-installer";
import setupIPCMain from "./src/project";
import { killAllTerminals } from "./src/project/terminal";
import { boundsToSave, WindowState } from "./src/window-state.core";
import { killAllGitWrites } from "./src/project/git-write";
import { getDataPath } from "./src/project/plugin-definitions";
import {
  getDrawioMimeType,
  resolveDrawioPath,
} from "./src/project/drawio-protocol.core";

// The drawio:// scheme serves the vendored drawio webapp (data/drawio-webapp)
// to the DRAWIO editor pane's iframe — one identical URL in dev and packaged.
// `standard: true` is required so relative URLs inside drawio's HTML resolve.
// Must run before app.whenReady().
protocol.registerSchemesAsPrivileged([
  {
    scheme: "drawio",
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);

// The built directory structure
//
// ├─┬─┬ dist
// │ │ └── index.html
// │ │
// │ ├─┬ dist-electron
// │ │ ├── main.js
// │ │ └── preload.js
// │
process.env.DIST = path.join(__dirname, "../dist");
process.env.VITE_PUBLIC = app.isPackaged
  ? process.env.DIST
  : path.join(process.env.DIST, "../public");

let win: BrowserWindow | null;
// 🚧 Use ['ENV_NAME'] avoid vite:define plugin - Vite@2.x
const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];

function getWindowState(): Partial<WindowState> {
  const stateFile = path.join(app.getPath("userData"), "window-state.json");
  try {
    const data = fs.readFileSync(stateFile, "utf-8");
    return JSON.parse(data);
  } catch {
    return {};
  }
}

function saveWindowState(
  win: BrowserWindow,
  savedState: Partial<WindowState>
): void {
  const current = win.isMaximized() ? win.getNormalBounds() : win.getBounds();
  const state: WindowState = {
    bounds: boundsToSave(current, savedState.bounds),
    isMaximized: win.isMaximized(),
  };
  const stateFile = path.join(app.getPath("userData"), "window-state.json");
  fs.writeFileSync(stateFile, JSON.stringify(state));
}

function createWindow() {
  const savedState = getWindowState();

  win = new BrowserWindow({
    width: savedState.bounds?.width ?? 900,
    height: savedState.bounds?.height ?? 700,
    x: savedState.bounds?.x,
    y: savedState.bounds?.y,
    minHeight: 700,
    minWidth: 800,
    autoHideMenuBar: true,
    icon: path.join(process.env.VITE_PUBLIC, "editor_icon.svg"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
    },
  });

  if (savedState.isMaximized) {
    win.maximize();
  }

  guardNavigation(win.webContents);

  win.on("close", () => {
    saveWindowState(win!, savedState);
  });

  // No UI left to report a running pull/push/commit: stop it.
  win.on("closed", killAllGitWrites);

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL);
    console.log("Loading URL: ", VITE_DEV_SERVER_URL);
  } else {
    // win.loadFile('dist/index.html')
    win.loadFile(path.join(process.env.DIST, "index.html"));
  }
}

/**
 * The app never opens a second window or navigates its own page away: file
 * content (DBML notes, markdown, frontmatter) can carry links, and a link
 * followed inside Electron would load a remote page with the app's
 * privileges. Web links go to the system browser instead; anything else
 * (file:, javascript:, custom schemes) is dropped.
 *
 * Two exceptions, both drawio's own output:
 *  - a blank window (`window.open()` with no URL, which arrives here as
 *    about:blank). drawio's print and preview open one and write the diagram
 *    into it.
 *  - a blob: URL created by the drawio page (`blob:drawio://…`). drawio's
 *    `openInNewWindow` shows an exported image this way (clicking an export
 *    preview, or an image save that targets `_blank`).
 * Electron does not pass the preload on to such a window (only security
 * settings carry over), so it gets no `window.project`; the same guard is
 * applied to it. A blob: URL from any other origin is denied.
 */
function guardNavigation(contents: WebContents) {
  const openIfWeb = (url: string) => {
    try {
      const { protocol: scheme } = new URL(url);
      if (scheme === "https:" || scheme === "http:" || scheme === "mailto:") {
        void shell.openExternal(url);
      }
    } catch {
      // Not a URL: ignore.
    }
  };
  contents.setWindowOpenHandler(({ url }) => {
    if (url === "about:blank" || url === "" || url.startsWith("blob:drawio://")) {
      return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true } };
    }
    openIfWeb(url);
    return { action: "deny" };
  });
  contents.on("did-create-window", (child) => guardNavigation(child.webContents));
  contents.on("will-navigate", (event, url) => {
    const strip = (u: string) => u.split("#")[0];
    if (strip(url) === strip(contents.getURL())) return;
    event.preventDefault();
    openIfWeb(url);
  });
}

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
    win = null;
  }
});

app.on("will-quit", () => {
  killAllGitWrites();
  killAllTerminals();
});

app.on("activate", () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

function setupDrawioProtocol() {
  const drawioRoot = path.join(getDataPath(), "drawio-webapp");
  protocol.handle("drawio", async (request) => {
    const filePath = resolveDrawioPath(new URL(request.url).pathname, drawioRoot);
    if (!filePath) return new Response("Not found", { status: 404 });
    try {
      const fileResponse = await net.fetch(pathToFileURL(filePath).toString());
      if (!fileResponse.ok) return new Response("Not found", { status: 404 });
      return new Response(fileResponse.body, {
        headers: { "Content-Type": getDrawioMimeType(filePath) },
      });
    } catch {
      // net.fetch rejects on a missing file, which the renderer would surface
      // as ERR_UNEXPECTED — answer a plain 404 instead.
      return new Response("Not found", { status: 404 });
    }
  });
}

app.whenReady().then(() => {
  setupDrawioProtocol();

  if (VITE_DEV_SERVER_URL) {
    installExtension([REDUX_DEVTOOLS, REACT_DEVELOPER_TOOLS])
      .then(([redux, react]) =>
        console.log(`Added Extensions:  ${redux.name}, ${react.name}`)
      )
      .catch((err) => console.log("An error occurred: ", err));
  }

  setupIPCMain();

  createWindow();
});
