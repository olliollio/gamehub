// Fetches the latest mod statistics (branch `stats-data`, see mod-stats.mjs) into src/data/stats/,
// where the page picks them up. Runs before `npm run dev` and `npm run build`. In the Docker build the
// workflow has already put the files there.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

const SOURCE = 'https://raw.githubusercontent.com/olliollio/gamehub/stats-data/dayz';
const folder = new URL('../src/data/stats/', import.meta.url);

mkdirSync(folder, { recursive: true });
for (const file of ['stats.json', 'mods.json']) {
  const target = new URL(file, folder);
  try {
    const response = await fetch(`${SOURCE}/${file}`, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    writeFileSync(target, await response.text());
  } catch (error) {
    if (!existsSync(target)) throw new Error(`Could not load ${file} for the stats page: ${error.message}`);
    console.warn(`Stats page: keeping the ${file} from last time (${error.message})`);
  }
}
