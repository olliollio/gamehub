import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Builds the Electron app's interface (apps/desktop/src/renderer) unchanged for Tauri.
 * Only two things differ: the bridge script that provides `window.gamehub` runs first, and
 * the page may talk to Tauri's IPC endpoint.
 */
const renderer = resolve(import.meta.dirname, '../desktop/src/renderer');
const bridge = resolve(import.meta.dirname, 'src/bridge.ts');

function tauriPage(): Plugin {
  const entry = resolve(renderer, 'src/main.tsx').replace(/\\/g, '/');
  return {
    name: 'gamehub-tauri-page',
    enforce: 'pre',
    transformIndexHtml: (html) => html.replace("connect-src 'self'", "connect-src 'self' ipc: http://ipc.localhost"),
    // First import of the entry module, so `window.gamehub` exists before any UI module reads it.
    transform(code, id) {
      if (id.replace(/\\/g, '/') !== entry) return null;
      return { code: `import ${JSON.stringify(bridge.replace(/\\/g, '/'))};\n${code}`, map: null };
    },
  };
}

export default defineConfig({
  root: renderer,
  plugins: [tauriPage(), react(), tailwindcss()],
  resolve: { alias: { '@renderer': resolve(renderer, 'src') } },
  server: { port: 5183, strictPort: true, fs: { allow: [resolve(import.meta.dirname, '../..')] } },
  clearScreen: false,
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    // Fonts stay real files: the page's Content-Security-Policy blocks fonts inlined as data: URLs.
    assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
  },
});
