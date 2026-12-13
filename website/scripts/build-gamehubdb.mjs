// Builds the site for www.gamehubdb.io (domain root, served by the VPS). The download button
// still talks to the GameHub server on gamehub-api.ollio.de, which allows any origin (CORS *).
//   npm run build:gamehubdb
import { spawnSync } from 'node:child_process';

const env = {
  ...process.env,
  GAMEHUB_WEB_SITE: 'https://www.gamehubdb.io',
  GAMEHUB_WEB_BASE: '/',
  GAMEHUB_API_URL: 'https://gamehub-api.ollio.de',
};
const result = spawnSync('npx', ['astro', 'build'], { stdio: 'inherit', env, shell: process.platform === 'win32' });
process.exit(result.status ?? 1);
