import { defineConfig } from 'vite'
import path from 'node:path'
import electron from 'vite-plugin-electron/simple'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    electron({
      main: {
        // Shortcut of `build.lib.entry`.
        entry: 'electron/main.ts',
        vite: {
          build: {
            rollupOptions: {
              // Native modules / binary-shipping packages: rollup can't bundle
              // them, so keep them external and require from node_modules at
              // runtime. electron-builder packages them (see electron-builder.json5).
              // - @resvg/resvg-js ships a prebuilt .node binary
              // - @vscode/ripgrep resolves a prebuilt `rg` binary at runtime
              // - node-pty ships a native pty.node (rebuilt for Electron in postinstall)
              external: ['@resvg/resvg-js', '@vscode/ripgrep', 'node-pty'],
            },
          },
        },
      },
      preload: {
        // Shortcut of `build.rollupOptions.input`.
        // Preload scripts may contain Web assets, so use the `build.rollupOptions.input` instead `build.lib.entry`.
        input: path.join(__dirname, 'electron/preload.ts'),
      },
      // Ployfill the Electron and Node.js built-in modules for Renderer process.
      // See 👉 https://github.com/electron-vite/vite-plugin-electron-renderer
      renderer: {},
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
})
