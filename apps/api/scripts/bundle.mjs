// Packs the server list service into one file for hosts without Docker (Mittwald):
//   apps/api/bundle/gamehub-api.mjs   everything incl. dependencies; start it with `node gamehub-api.mjs`
// No `npm install` needed on the server. Run from the repository root
// via `npm run api:bundle` (builds the shared packages first).
import { build } from 'esbuild';
import { statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// `node scripts/bundle.mjs app`: the launcher's small service on the VPS instead (src/app.ts, deploy/app-vps).
const app = process.argv[2] === 'app';
const outfile = path.join(root, 'bundle', app ? 'gamehub-app.mjs' : 'gamehub-api.mjs');

await build({
  entryPoints: [path.join(root, 'src', app ? 'app.ts' : 'index.ts')],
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
