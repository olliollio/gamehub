import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  main: {
    // `dependencies` (electron-log, steamworks.js) stay external; workspace packages and zod are bundled.
    build: { externalizeDeps: true },
    // Server-list URL baked into release builds: GAMEHUB_RELEASE_API_URL=https://… npm run dist
    define: { __GAMEHUB_RELEASE_API_URL__: JSON.stringify(process.env['GAMEHUB_RELEASE_API_URL'] ?? '') },
  },
  preload: {
    build: { externalizeDeps: true },
  },
  renderer: {
    resolve: {
      alias: { '@renderer': resolve(__dirname, 'src/renderer/src') },
    },
    plugins: [react(), tailwindcss()],
    // Fonts stay real files: the page's Content-Security-Policy blocks fonts inlined as data: URLs.
    build: { assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined) },
  },
});
