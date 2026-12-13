// postinstall: build node-pty's native module for Electron, but only where
// the package ships no prebuilt binary for this platform/arch.
// node-pty loads `prebuilds/<platform>-<arch>/pty.node` (macOS, Windows) on
// its own; @electron/rebuild does not recognise that layout and would always
// compile from source (node-gyp + a full toolchain, VS Build Tools on
// Windows). Linux has no prebuilds, so it compiles there.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

let ptyDir;
try {
  ptyDir = path.dirname(require.resolve("node-pty/package.json"));
} catch {
  console.log("[rebuild-node-pty] node-pty not installed; skipping.");
  process.exit(0);
}

const prebuild = path.join(ptyDir, "prebuilds", `${process.platform}-${process.arch}`, "pty.node");
if (fs.existsSync(prebuild)) {
  console.log(`[rebuild-node-pty] using node-pty prebuild for ${process.platform}-${process.arch}.`);
  process.exit(0);
}

execFileSync("npx", ["--no-install", "electron-rebuild", "-f", "-o", "node-pty"], {
  stdio: "inherit",
  shell: process.platform === "win32",
});
