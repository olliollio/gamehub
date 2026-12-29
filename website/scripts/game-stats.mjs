// Counts players, servers, maps and settings of all six games for the pages gamehubdb.io/stats/ and
// gamehubdb.io/stats/<game>/ (StatsOverviewPage.astro, GameStatsPage.astro).
// Run once a day by .github/workflows/mod-stats.yml, which keeps the results on the branch `stats-data`:
//   node scripts/game-stats.mjs <folder with a checkout of stats-data>
// Writes
//   games/stats.json    everything the pages show, by game
//   games/history.json  { "<game>": { "<date>": [peak, average, servers, servers people play on] } }
// A game whose list does not load keeps its numbers of the day before.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// The website's own rules, so the numbers fit the server list pages. Node runs the TypeScript as it is.
import { modeOf, toRows } from '../src/scripts/server-list.ts';

// Public addresses, no key needed (LauncherDB). Fake, farmed and duplicate listings are already left out.
const API = 'https://api.gamehubdb.io/v1';
const GAMES = ['dayz', 'rust', '7dtd', 'scum', 'pz', 'asa'];
const HOUR = 3_600_000;

const TOP_SERVERS = 25;
const TOP_MAPS = 12;
const TOP_COUNTRIES = 10;
/** Far fewer servers than the last time means the list is broken, not that the game shrank. */
const MIN_SHARE_OF_LAST = 0.5;

const out = process.argv[2];
if (!out) throw new Error('Usage: node scripts/game-stats.mjs <output folder>');
const folder = join(out, 'games');
mkdirSync(folder, { recursive: true });
const read = (file) => (existsSync(join(folder, file)) ? JSON.parse(readFileSync(join(folder, file), 'utf8')) : {});

async function load(path) {
  const response = await fetch(`${API}/${path}`, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const data = await response.json();
  if (Date.now() - data.generatedAt > 6 * HOUR) throw new Error(`${path} is old: ${new Date(data.generatedAt).toISOString()}`);
  return data;
}

/* ---------- What a server says ---------- */

/** Its usual number of players for each two hours of the day (UTC). Nothing known counts as nobody there. */
const hoursOf = (s) => Array.from({ length: 12 }, (_, i) => s.typicalPlayers?.[i] ?? 0);
const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);
/** Usual players, averaged over the whole day: fair to servers all over the world, whenever we count. */
const usual = (s) => sum(hoursOf(s)) / 12;

/** The first group whose upper end holds the number: ranges(150, [[100, '≤100'], [Infinity, '>100']]). */
const range = (n, groups) => (typeof n === 'number' ? groups.find(([max]) => n <= max)[1] : null);
const multiplier = (n) => range(n, [[1, '1x'], [2, '2x'], [3, '3x'], [5, '4–5x'], [10, '6–10x'], [Infinity, '>10x']]);
const percent = (n) => range(n, [[99, '<100%'], [100, '100%'], [150, '101–150%'], [200, '151–200%'], [Infinity, '>200%']]);
const either = (value, yes, no) => (typeof value === 'boolean' ? (value ? yes : no) : null);

const mode = (game) => (s) => modeOf(game, s);
const kind = (s) => either(s.official, 'official', 'community');
const mods = (s) => either(s.modded, 'modded', 'vanilla');
const access = (s) => (s.whitelist ? 'whitelist' : either(s.passwordProtected, 'password', 'open'));

/**
 * The boxes of each game: a function that puts a server into a group, null if it does not say.
 * `order` keeps groups like team sizes in their natural order, all others are sorted by players.
 */
const PANELS = {
  dayz: { view: { of: (s) => s.perspective ?? null }, mode: { of: mode('dayz') }, mods: { of: mods }, kind: { of: kind }, access: { of: access } },
  rust: {
    wipe: { of: (s) => s.rust?.wipeCycle ?? null, order: ['weekly', 'biweekly', 'monthly'] },
    team: {
      of: (s) => (s.rust?.teamLimit === 0 ? '0' : range(s.rust?.teamLimit, [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [8, '5–8'], [16, '9–16'], [Infinity, '>16']])),
      order: ['1', '2', '3', '4', '5–8', '9–16', '>16', '0'],
    },
    rate: { of: (s) => multiplier(s.rust?.gatherRate), order: ['1x', '2x', '3x', '4–5x', '6–10x', '>10x'] },
    mode: { of: mode('rust') },
    mods: { of: (s) => (s.rust?.modes.includes('modded') ? 'modded' : s.rust?.modes.includes('vanilla') ? 'vanilla' : null) },
    // A server can have several of these, or none.
    style: { of: (s) => (s.rust?.modes ?? []).filter((m) => ['premium', 'creative', 'softcore', 'hardcore', 'roleplay'].includes(m)) },
  },
  '7dtd': {
    killing: { of: (s) => s.pvpMode ?? null },
    world: { of: (s) => (!s.map ? null : s.map === 'Navezgane' ? 'navezgane' : /^pregen/i.test(s.map) ? 'pregen' : 'random') },
    mods: { of: mods },
    xp: { of: (s) => percent(s.sevenDays?.xp), order: ['<100%', '100%', '101–150%', '151–200%', '>200%'] },
    loot: { of: (s) => percent(s.sevenDays?.loot), order: ['<100%', '100%', '101–150%', '151–200%', '>200%'] },
    moon: {
      of: (s) => range(s.sevenDays?.bloodMoonEvery, [[0, 'off'], [6, '1–6'], [7, '7'], [14, '8–14'], [Infinity, '>14']]),
      order: ['1–6', '7', '8–14', '>14', 'off'],
    },
    dayLength: { of: (s) => range(s.sevenDays?.dayLength, [[59, '<60'], [60, '60'], [90, '61–90'], [120, '91–120'], [Infinity, '>120']]), order: ['<60', '60', '61–90', '91–120', '>120'] },
    crossplay: { of: (s) => either(s.crossplay, 'yes', 'no') },
    access: { of: access },
  },
  scum: {
    mode: { of: mode('scum') },
    loot: { of: (s) => multiplier(Number(s.tags?.find((t) => /^loot:x/.test(t))?.slice(6)) || null), order: ['1x', '2x', '3x', '4–5x', '6–10x', '>10x'] },
    kind: { of: kind },
    access: { of: access },
  },
  pz: {
    mode: { of: mode('pz') },
    modCount: { of: (s) => range(s.modCount, [[0, '0'], [25, '1–25'], [100, '26–100'], [200, '101–200'], [Infinity, '>200']]), order: ['0', '1–25', '26–100', '101–200', '>200'] },
    access: { of: access },
  },
  asa: {
    mode: { of: mode('asa') },
    kind: { of: kind },
    platforms: { of: (s) => ['crossplay', 'pc-only', 'console-only'].find((t) => s.tags?.includes(t)) ?? null },
    mods: { of: (s) => (s.modIds?.length ? 'modded' : 'vanilla') },
    access: { of: access },
  },
};

/* ---------- Counting ---------- */

/** Rows [group, servers, usual players], and how many servers say anything at all. */
function group(servers, of, order) {
  const groups = new Map();
  let known = 0;
  for (const s of servers) {
    const value = of(s);
    if (value === null || value === undefined || value === '') continue;
    known++;
    for (const key of Array.isArray(value) ? value : [value]) {
      const g = groups.get(key) ?? [0, 0];
      g[0]++;
      g[1] += usual(s);
      groups.set(key, g);
    }
  }
  const rows = [...groups].map(([key, [n, players]]) => [key, n, Math.round(players)]);
  rows.sort(order ? (a, b) => order.indexOf(a[0]) - order.indexOf(b[0]) : (a, b) => b[2] - a[2] || b[1] - a[1]);
  return { known, rows };
}

function maps(game, servers) {
  if (game !== 'dayz' && game !== 'asa') return null; // the others use random worlds, or do not say
  const names = new Map(toRows(game, servers).map((r) => [r.s, r.map]));
  const { rows } = group(servers, (s) => names.get(s) ?? null);
  return { count: rows.length, rows: rows.slice(0, TOP_MAPS) };
}

/**
 * The most played servers. Left out: those the server list hides as suspicious, and player counts that never move.
 * In ARK the official servers too: hundreds of them are full every day, so no other server would show.
 */
function topServers(game, servers) {
  const moves = (s) => new Set((s.typicalPlayers ?? []).filter((n) => n !== null)).size > 1;
  return toRows(game, servers)
    .filter((r) => moves(r.s) && !(game === 'asa' && r.s.official))
    .sort((a, b) => usual(b.s) - usual(a.s))
    .slice(0, TOP_SERVERS)
    .map(({ s, name }) => ({ name: name.replace(/\uFFFD+$/, ''), address: s.address, country: s.country ?? null, average: Math.round(usual(s)), busiest: Math.max(...hoursOf(s)), slots: s.maxPlayers }));
}

const stats = read('stats.json');
const history = read('history.json');
const totals = await load('stats');
let failed = 0;

for (const game of GAMES) {
  try {
    const { servers, generatedAt } = await load(`servers?game=${game}`);
    const last = stats[game]?.servers.all ?? 0;
    if (!servers.length || servers.length < last * MIN_SHARE_OF_LAST) throw new Error(`only ${servers.length} servers, last time ${last}`);
    const peak = totals.games[game]?.peakPlayers24h;
    if (!peak) throw new Error('no peak');

    const hours = Array.from({ length: 12 }, (_, i) => sum(servers.map((s) => hoursOf(s)[i])));
    const played = servers.filter((s) => usual(s) > 0).length;
    const average = Math.round(sum(hours) / 12);
    stats[game] = {
      generatedAt,
      players: { peak, average, hours },
      servers: { all: servers.length, played },
      regions: group(servers, (s) => s.region ?? null).rows,
      countries: group(servers, (s) => s.country ?? null).rows.slice(0, TOP_COUNTRIES),
      maps: maps(game, servers),
      panels: Object.fromEntries(Object.entries(PANELS[game]).map(([key, p]) => [key, group(servers, p.of, p.order)])),
      top: topServers(game, servers),
    };
    const date = new Date(generatedAt).toISOString().slice(0, 10);
    history[game] = { ...history[game], [date]: [peak, average, servers.length, played] };
    console.log(`${game} ${date}: ${servers.length} servers, peak ${peak}, average ${average}`);
  } catch (error) {
    failed++;
    console.log(`::warning::${game} keeps its last numbers: ${error.message}`);
  }
}
if (failed === GAMES.length) throw new Error('No game could be counted');

writeFileSync(join(folder, 'stats.json'), `${JSON.stringify(stats)}\n`);
// One line per day, so the history of the branch stays readable.
writeFileSync(
  join(folder, 'history.json'),
  `{\n${Object.entries(history)
    .map(([game, days]) => `"${game}": {\n${Object.entries(days).sort().map(([d, n]) => ` "${d}": ${JSON.stringify(n)}`).join(',\n')}\n}`)
    .join(',\n')}\n}\n`,
);
