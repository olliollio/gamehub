// @ts-check
import { defineConfig } from 'astro/config';

// Static one-page site. `npm run build` writes plain HTML/CSS/JS to dist/,
// which any web server (Caddy on the VPS, Cloudflare Pages, …) can serve.
export default defineConfig({
  output: 'static',
  server: { port: 4321, host: true },
  devToolbar: { enabled: false },
});
