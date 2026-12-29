// Counts the mods on all DayZ servers for the page gamehubdb.io/stats/dayz/mods/ (ModStatsPage.astro).
// Run once a day by .github/workflows/mod-stats.yml, which keeps the results on the branch `stats-data`:
//   node scripts/mod-stats.mjs <folder with a checkout of stats-data>
// Writes
//   dayz/days/<date>.json  { "<mod id>": [servers, players] }, the history for rising and falling mods
//   dayz/stats.json        everything the page shows
//   dayz/mods.json         every mod in use, for the search on the page
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Public list, no key needed (LauncherDB). Fake, farmed and duplicate listings are already left out.
const LIST_URL = 'https://api.gamehubdb.io/v1/servers?game=dayz';
const DAY = 86_400_000;

const TOP = 100;
const SHORT = 8; // rows in the small tables
const WINTER = /winter|snow|christmas|xmas|santa/i;
const WINTER_MONTHS = [11, 12, 1, 2];
const OLD_YEARS = 2;
/** Fewer readable servers than this means the list is broken, not that DayZ shrank. */
const MIN_SERVERS = 3000;
// A mod is rising or falling when this many servers more or fewer run it than about a week ago.
const TREND_DAYS = 7;
const TREND_MIN_DAYS = 3; // until there is a week of history
const TREND_MIN_CHANGE = 10;
const TREND_MAX_DRIFT = 0.1; // days whose number of readable servers is too different are not compared

const out = process.argv[2];
if (!out) throw new Error('Usage: node scripts/mod-stats.mjs <output folder>');
const folder = join(out, 'dayz');
const daysFolder = join(folder, 'days');
mkdirSync(daysFolder, { recursive: true });

const response = await fetch(LIST_URL, { signal: AbortSignal.timeout(120_000) });
if (!response.ok) throw new Error(`Server list: HTTP ${response.status}`);
const list = await response.json();
const now = list.generatedAt;
if (Date.now() - now > DAY / 4) throw new Error(`Server list is old: ${new Date(now).toISOString()}`);

const sum = (items, value) => items.reduce((total, item) => total + (value(item) ?? 0), 0);
const players = (s) => s.players ?? 0;

const servers = list.servers.map((s) => ({ ...s, mods: [...new Set(s.modIds ?? [])] }));
const read = servers.filter((s) => s.mods.length > 0);
const modded = servers.filter((s) => s.modded || s.mods.length > 0);
if (read.length < MIN_SERVERS) throw new Error(`Only ${read.length} servers with mods in the list, keeping the last results`);

/** Mod id -> { servers, players, behind } */
const mods = new Map();
for (const s of read) {
  for (const id of s.mods) {
    const m = mods.get(id) ?? { servers: 0, players: 0, behind: 0 };
    m.servers++;
    m.players += players(s);
    mods.set(id, m);
  }
  for (const id of new Set(s.modsOutdated ?? [])) if (mods.has(id)) mods.get(id).behind++;
}

const gone = (id) => id in (list.modStatus ?? {}); // removed from the Workshop, or hidden there: no page to link to
const describe = (id) => ({
  id,
  name: (list.modNames[id] ?? '').trim() || id,
  servers: mods.get(id)?.servers ?? 0,
  players: mods.get(id)?.players ?? 0,
  updated: list.modUpdated?.[id] ? list.modUpdated[id] * 1000 : null,
  gone: gone(id),
});
const byServers = (a, b) => b.servers - a.servers || b.players - a.players;
const byPlayers = (a, b) => b.players - a.players || b.servers - a.servers;
const all = [...mods.keys()].map(describe).sort(byServers);

// Most used: the top by servers and the top by players, so the page can sort by both.
const topIds = new Set([...all.slice(0, TOP), ...[...all].sort(byPlayers).slice(0, TOP)].map((m) => m.id));

const date = new Date(now).toISOString().slice(0, 10);
const today = Object.fromEntries(all.filter((m) => m.servers >= 2).map((m) => [m.id, [m.servers, m.players]]));

/** Compares with the day about a week ago. Null as long as there is no day to compare with. */
function trend() {
  const age = (d) => Math.round((Date.parse(date) - Date.parse(d)) / DAY);
  const days = readdirSync(daysFolder)
    .map((f) => f.replace(/\.json$/, ''))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && age(d) >= TREND_MIN_DAYS && age(d) <= TREND_DAYS + 3)
    // The day closest to a week ago.
    .sort((a, b) => Math.abs(age(a) - TREND_DAYS) - Math.abs(age(b) - TREND_DAYS));
  for (const since of days) {
    const day = JSON.parse(readFileSync(join(daysFolder, `${since}.json`), 'utf8'));
    if (Math.abs(day.servers / read.length - 1) > TREND_MAX_DRIFT) continue;
    const changes = [...new Set([...Object.keys(day.mods), ...Object.keys(today)])]
      .filter((id) => list.modNames[id] || mods.has(id)) // no name any more: nothing to show
      .map((id) => ({ ...describe(id), before: day.mods[id]?.[0] ?? 0 }))
      .filter((m) => Math.abs(m.servers - m.before) >= TREND_MIN_CHANGE);
    return {
      since,
      rising: changes.filter((m) => m.servers > m.before).sort((a, b) => b.servers - b.before - (a.servers - a.before)).slice(0, SHORT),
      falling: changes.filter((m) => m.servers < m.before).sort((a, b) => a.servers - a.before - (b.servers - b.before)).slice(0, SHORT),
    };
  }
  return null;
}

function winter() {
  if (!WINTER_MONTHS.includes(new Date(now).getUTCMonth() + 1)) return null;
  const found = all.filter((m) => WINTER.test(m.name));
  const ids = new Set(found.map((m) => m.id));
  const on = read.filter((s) => s.mods.some((id) => ids.has(id)));
  return { servers: on.length, players: sum(on, players), mods: found.slice(0, SHORT) };
}

const removed = all.filter((m) => list.modStatus?.[m.id] === 'removed');
const removedIds = new Set(removed.map((m) => m.id));
const old = all.filter((m) => m.updated !== null && now - m.updated > OLD_YEARS * 365 * DAY);
const behind = all.map((m) => ({ ...m, behind: mods.get(m.id).behind })).filter((m) => m.behind > 0);
const counts = read.map((s) => s.mods.length).sort((a, b) => a - b);

const stats = {
  generatedAt: now,
  players: { all: sum(servers, players), modded: sum(modded, players), read: sum(read, players) },
  servers: { all: servers.length, read: read.length, unread: modded.length - read.length },
  mods: {
    count: all.length,
    typical: counts[Math.floor(counts.length / 2)],
    single: all.filter((m) => m.servers === 1).length,
    popular: all.filter((m) => m.servers >= 100).length,
  },
  top: all.filter((m) => topIds.has(m.id)),
  trend: trend(),
  winter: winter(),
  outdated: {
    servers: read.filter((s) => s.modsOutdated?.length).length,
    mods: behind.sort((a, b) => b.behind - a.behind).slice(0, SHORT),
  },
  removed: {
    count: removed.length,
    servers: read.filter((s) => s.mods.some((id) => removedIds.has(id))).length,
    mods: removed.slice(0, SHORT),
  },
  old: { count: old.length, mods: old.slice(0, SHORT) },
};

writeFileSync(join(folder, 'stats.json'), `${JSON.stringify(stats, null, 1)}\n`);
writeFileSync(
  join(folder, 'mods.json'),
  JSON.stringify({
    generatedAt: now,
    source: 'LauncherDB',
    fields: ['id', 'name', 'servers', 'players', 'updated (Unix seconds)', 'on the Workshop'],
    mods: all.map((m) => [m.id, m.name, m.servers, m.players, m.updated && m.updated / 1000, m.gone ? 0 : 1]),
  }),
);
writeFileSync(join(daysFolder, `${date}.json`), JSON.stringify({ generatedAt: now, servers: read.length, mods: today }));
console.log(`${date}: ${read.length} servers, ${all.length} mods, compared with ${stats.trend?.since ?? 'nothing yet'}`);
