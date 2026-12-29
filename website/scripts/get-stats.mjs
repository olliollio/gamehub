// Fetches the latest mod statistics (branch `stats-data`, see mod-stats.mjs and game-stats.mjs) into src/data/stats/,
// where the pages pick them up. Runs before `npm run dev` and `npm run build`. In the Docker build the
// workflow has already put the files there.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

const SOURCE = 'https://raw.githubusercontent.com/olliollio/gamehub/stats-data';
const folder = new URL('../src/data/stats/', import.meta.url);

mkdirSync(folder, { recursive: true });
const files = {
  'stats.json': 'dayz/stats.json',
  'mods.json': 'dayz/mods.json',
  'game-stats.json': 'games/stats.json',
  'game-history.json': 'games/history.json',
};
for (const [file, path] of Object.entries(files)) {
  const target = new URL(file, folder);
  try {
    const response = await fetch(`${SOURCE}/${path}`, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    writeFileSync(target, await response.text());
  } catch (error) {
    if (!existsSync(target)) throw new Error(`Could not load ${file} for the stats pages: ${error.message}`);
    console.warn(`Stats pages: keeping the ${file} from last time (${error.message})`);
  }
}
