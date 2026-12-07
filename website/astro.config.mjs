// @ts-check
import { defineConfig } from 'astro/config';

// Static one-page site. `npm run build` writes plain HTML/CSS/JS to dist/,
// which any web server (Caddy on the VPS, Mittwald, Cloudflare Pages, …) can serve.
//
// Two settings for where the site lives (see scripts/build-ollio.mjs):
//   GAMEHUB_WEB_BASE  folder on the domain, e.g. /gamehub for ollio.de/gamehub (default: the domain root)
//   GAMEHUB_API_URL   address of the GameHub server for the download button, e.g. https://gamehub-api.ollio.de
//                     (default: the same domain, as with Caddy on the VPS)
const base = process.env.GAMEHUB_WEB_BASE?.trim() || '/';
// Full address of the domain, for the language links search engines read (hreflang), e.g. https://ollio.de
const site = process.env.GAMEHUB_WEB_SITE?.trim() || undefined;
const api = (process.env.GAMEHUB_API_URL ?? '').trim().replace(/\/+$/, '');

export default defineConfig({
  output: 'static',
  site,
  base,
  server: { port: 4321, host: true },
  devToolbar: { enabled: false },
  vite: {
    define: { 'import.meta.env.GAMEHUB_API_URL': JSON.stringify(api) },
  },
});
