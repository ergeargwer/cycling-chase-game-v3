import { defineConfig } from 'vite'
import path from 'path'

// GitHub Pages project site: VITE_BASE=/cycling-chase-game-v3/
// Local / Electron / relative path default './'
const base = process.env.VITE_BASE || './'

export default defineConfig({
  root: path.resolve(__dirname, 'src/renderer'),
  publicDir: path.resolve(__dirname, 'public'),
  base,
  build: {
    target: 'es2022',
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    // Phase 5.1: second entry for the BLE test page. The main game entry
    // is unchanged; ble-test.html is a standalone dev/test page that shares
    // the same styles and base path.
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'src/renderer/index.html'),
        'ble-test': path.resolve(__dirname, 'src/renderer/ble-test.html'),
      },
    },
  },
  server: {
    port: 5173,
    // Renderer imports ../../core, ../../world, … which live outside the
    // vite root (src/renderer). Allow serving from the project root.
    fs: {
      allow: [path.resolve(__dirname)],
    },
  },
})
