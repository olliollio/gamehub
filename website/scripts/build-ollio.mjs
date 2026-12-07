// Builds the site for the test phase: ollio.de/gamehub, download from the GameHub server
// on gamehub-api.ollio.de. Upload the content of dist/ into the folder html/gamehub (SFTP).
//   npm run build:ollio
import { spawnSync } from 'node:child_process';

const env = {
  ...process.env,
  GAMEHUB_WEB_SITE: 'https://ollio.de',
  GAMEHUB_WEB_BASE: '/gamehub',
  GAMEHUB_API_URL: 'https://gamehub-api.ollio.de',
};
const result = spawnSync('npx', ['astro', 'build'], { stdio: 'inherit', env, shell: process.platform === 'win32' });
process.exit(result.status ?? 1);
