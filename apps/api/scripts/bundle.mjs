// Packs the server list service into one file for hosts without Docker (Mittwald):
//   apps/api/bundle/gamehub-api.mjs   everything incl. dependencies; start it with `node gamehub-api.mjs`
// No `npm install` needed on the server. Run from the repository root
// via `npm run api:bundle` (builds the shared packages first).
import { build } from 'esbuild';
import { statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outfile = path.join(root, 'bundle', 'gamehub-api.mjs');

await build({
  entryPoints: [path.join(root, 'src', 'index.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20.12',
  // pg tries this optional native add-on and falls back to plain JavaScript without it.
  external: ['pg-native'],
  // Some dependencies (pg) are CommonJS and call require().
  banner: { js: "import { createRequire as __gamehubRequire } from 'node:module'; const require = __gamehubRequire(import.meta.url);" },
  legalComments: 'none',
  logLevel: 'warning',
});

console.log(`bundle: ${path.relative(process.cwd(), outfile)} (${Math.round(statSync(outfile).size / 1024)} KB)`);
