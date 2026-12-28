// Collects the release notes of the launcher (apps/desktop/release-notes/<version>.md) for the page /changelog/
// into src/data/changelog/releases.json, newest first. Runs before `npm run dev` and `npm run build`; the Docker
// build does not see the launcher's folder, so there the workflow runs it first.
//
// Notes are written before their version is online. Everything newer than what the GameHub server offers for
// download is left out, and without an answer from the server there is no new list.
//
// Dates: the newest version has its real one from the server, older ones the day their notes were added in git
// (so the workflow needs the full history).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LATEST = 'https://gamehub-api.ollio.de/v1/app/latest';
const notes = new URL('../../apps/desktop/release-notes/', import.meta.url);
const folder = new URL('../src/data/changelog/', import.meta.url);
const target = new URL('releases.json', folder);

/** Below 0 when version a is older than b. */
function compare(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

async function latestRelease(tries = 3) {
  try {
    const response = await fetch(LATEST, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const release = await response.json();
    if (!/^\d+\.\d+\.\d+$/.test(release?.version)) throw new Error('no version in the answer');
    return release;
  } catch (error) {
    if (tries <= 1) throw error;
    await new Promise((done) => setTimeout(done, 5_000));
    return latestRelease(tries - 1);
  }
}

/** The day the notes were added, null for a file that is not committed yet. */
function addedOn(file) {
  const dates = execFileSync('git', ['log', '--no-renames', '--diff-filter=A', '--format=%cI', '--', file], { cwd: fileURLToPath(notes), encoding: 'utf8' });
  const first = dates.trim().split('\n').pop();
  return first ? new Date(first).toISOString() : null;
}

try {
  const latest = await latestRelease();
  const releases = readdirSync(notes)
    .filter((file) => /^\d+\.\d+\.\d+\.md$/.test(file))
    .map((file) => ({ file, version: file.slice(0, -3) }))
    .filter((r) => compare(r.version, latest.version) <= 0)
    .sort((a, b) => compare(b.version, a.version))
    .map(({ file, version }) => ({
      version,
      date: (version === latest.version && latest.releaseDate) || addedOn(file),
      changes: readFileSync(new URL(file, notes), 'utf8').split(/\r?\n/).map((line) => line.replace(/^\s*-\s+/, '').trim()).filter(Boolean),
    }));
  if (!releases.length) throw new Error('no release notes found');
  mkdirSync(folder, { recursive: true });
  writeFileSync(target, `${JSON.stringify(releases, null, 2)}\n`);
} catch (error) {
  if (!existsSync(target)) throw new Error(`Could not collect the release notes for the changelog: ${error.message}`);
  console.warn(`Changelog: keeping the list from last time (${error.message})`);
}
