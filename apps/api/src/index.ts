import path from 'node:path';
import type { Logger } from '@gamehub/dayz-core';
import { GAMES } from '@gamehub/games';
import { loadConfig } from './config.js';
import { crawlRound, updateModSizes } from './crawler.js';
import { lookupInvite } from './discord.js';
import { Database } from './db.js';
import { createHttpServer } from './http.js';
import { ReleaseReader } from './releases.js';
import { RustMaps } from './rust-maps.js';
import { GeoRegions } from './geo.js';
import { fetchPopulatedServers } from './steam-list.js';
import { UsageStats } from './usage.js';
import { PzStore, RustStore, SevenDaysStore, ServerStore, type BaseStore } from './store.js';

const log: Logger = {
  debug: () => {},
  info: (...a) => console.log(new Date().toISOString(), ...a),
  warn: (...a) => console.warn(new Date().toISOString(), ...a),
  error: (...a) => console.error(new Date().toISOString(), ...a),
};

const config = loadConfig();
const dayz = new ServerStore(config.dataDir, config.retentionMs);
// DayZ keeps its original snapshot name so existing data survives the upgrade.
// GAMES picks the games (default dayz,rust,7dtd,pz); GAMES=dayz switches the others off.
const enabled = new Set((process.env['GAMES'] ?? 'dayz,rust,7dtd,pz').split(',').map((g) => g.trim()));
const rust = enabled.has('rust') ? new RustStore(config.dataDir, config.retentionMs, Date.now, 'rust.json') : null;
const sevenDays = enabled.has('7dtd') ? new SevenDaysStore(config.dataDir, config.retentionMs, Date.now, '7dtd.json') : null;
// Project Zomboid: the app reads LauncherDB's list first; this one is its fallback.
const pz = enabled.has('pz') ? new PzStore(config.dataDir, config.retentionMs, Date.now, 'pz.json') : null;
/** Games whose list is the Steam list alone (settings in its tags): nothing to crawl. */
const tagGames: Array<['rust' | '7dtd' | 'pz', BaseStore<unknown>]> = [];
if (rust) tagGames.push(['rust', rust]);
if (sevenDays) tagGames.push(['7dtd', sevenDays]);
if (pz) tagGames.push(['pz', pz]);
const stores: Array<[string, BaseStore<unknown>]> = [['dayz', dayz], ...tagGames];

// Server regions by IP (DB-IP, once a month) for the app's region filter. GEOIP=0 switches it off.
const geo = process.env['GEOIP'] === '0' ? null : new GeoRegions({ dataDir: config.dataDir, log, urlTemplate: process.env['GEOIP_URL']?.trim() || undefined });
if (geo) {
  geo.loadCached();
  for (const [, store] of stores) store.setRegionLookup((ip) => geo.lookup(ip));
  // Re-applied after a new table: the stores drop their cached list and the next one carries the new regions.
  const apply = () => {
    for (const [, store] of stores) store.setRegionLookup((ip) => geo.lookup(ip));
  };
  const check = () => void geo.update().then(apply, (err) => log.warn('[geo] update failed:', (err as Error).message));
  // A little after start, so the first server list goes out first; then once a day.
  setTimeout(check, 20_000).unref();
  setInterval(check, 86_400_000).unref();
}

// With DATABASE_URL (Docker setup on the server) state lives in Postgres, otherwise in JSON files.
const db = config.databaseUrl ? Database.connect(config.databaseUrl) : null;

async function loadState(): Promise<void> {
  if (!db) {
    for (const [, store] of stores) store.load();
    return;
  }
  await db.migrate();
  for (const [game, store] of stores) {
    const snapshot = await db.loadSnapshot(game);
    // First start with a database: take over an existing JSON snapshot, if any.
    if (snapshot) store.restore(snapshot);
    else store.load();
  }
}

async function saveState(store: BaseStore<unknown>, game: string): Promise<void> {
  if (!db) return store.save();
  await db.saveSnapshot(game, store.snapshot());
  await db.recordStats(game, store.stats());
}

let refreshing = false;
async function refresh(): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  try {
    // Steam lists of every game first, so a fresh start serves Rust and 7 Days to Die at once
    // instead of after DayZ's mod crawl (which can take many minutes).
    let dayzListed = false;
    try {
      const entries = await fetchPopulatedServers(config.steamApiKey, GAMES.dayz.steamAppId);
      dayz.applySteamList(entries);
      dayzListed = true;
      log.info(`[dayz] ${entries.length} populated servers`);
    } catch (err) {
      log.error('[dayz] refresh failed:', (err as Error).message);
    }
    // Rust, 7 Days to Die: everything comes from the Steam list tags, nothing to crawl
    for (const [game, store] of tagGames) {
      try {
        const entries = await fetchPopulatedServers(config.steamApiKey, GAMES[game].steamAppId);
        store.applySteamList(entries);
        log.info(`[${game}] ${entries.length} populated servers`);
        await saveState(store, game);
      } catch (err) {
        log.error(`[${game}] refresh failed:`, (err as Error).message);
      }
    }
    // DayZ: mod-list crawl
    if (dayzListed) {
      try {
        // MOD_CRAWL=0 where the host blocks outgoing UDP (Mittwald): every query would only time out
        // and hold up the next list refresh. The app then reads mods when a server is opened.
        if (process.env['MOD_CRAWL'] !== '0') await crawlRound(dayz, { concurrency: config.crawlConcurrency, ttlMs: config.modListTtlMs }, log);
        // Download sizes for the "playable in about 12 min" hint in the app. Kept in the snapshot,
        // so a restart asks Steam only for new mods; known sizes are re-read once a week
        // (they change little, and only when a mod updates).
        await updateModSizes(dayz, { ttlMs: 7 * 86_400_000 }, log).catch((err) => log.warn('[mod sizes] failed:', (err as Error).message));
        await saveState(dayz, 'dayz');
      } catch (err) {
        log.error('[dayz] crawl failed:', (err as Error).message);
      }
    }
    log.info('[stats]', Object.fromEntries(stores.map(([game, store]) => [game, store.stats()])));
  } finally {
    refreshing = false;
  }
}

await loadState();
log.info(`[start] ${dayz.size} DayZ servers from ${db ? 'database' : 'snapshot'}${tagGames.map(([game, store]) => `, ${store.size} ${game}`).join('')}`);
if (!config.seedToken) log.info('[start] SEED_TOKEN not set (or shorter than 24 characters): the seed script cannot send mod lists');

// RustMaps.com key (secret, in .env): without it the app shows no Rust map previews.
const rustMapsKey = process.env['RUSTMAPS_API_KEY']?.trim();
const rustMaps = rust && rustMapsKey ? new RustMaps({ apiKey: rustMapsKey, generatePerDay: Number(process.env['RUSTMAPS_GENERATE_PER_DAY']) || 40, log }) : null;
if (rust && !rustMaps) log.info('[start] RUSTMAPS_API_KEY not set: no Rust map previews');

// Download and usage counts (numbers only, no IPs), readable at /v1/stats?key=<STATS_KEY>.
// Without STATS_KEY (secret, in .env, at least 24 characters) nothing is counted.
const statsKey = process.env['STATS_KEY']?.trim();
const usage = statsKey && statsKey.length >= 24 ? new UsageStats(path.join(config.dataDir, 'usage.json')) : null;
usage?.load();
const usageSaver = usage ? setInterval(() => usage.save(), 60_000) : null;
if (!usage) log.info('[start] STATS_KEY not set: no download counts');

const reportTotals: Record<string, number> = {};
const server = createHttpServer({ dayz, ...(rust ? { rust } : {}), ...(sevenDays ? { '7dtd': sevenDays } : {}), ...(pz ? { pz } : {}) }, {
  trustProxy: process.env['TRUST_PROXY'] === '1',
  releases: new ReleaseReader(config.updatesDir),
  // SERVE_UPDATES=1: this process serves the update files itself (no Caddy in front, e.g. Mittwald).
  updatesDir: process.env['SERVE_UPDATES'] === '1' ? config.updatesDir : null,
  seedToken: config.seedToken,
  rustMaps,
  usage,
  statsKey: usage ? statsKey : null,
  onReports: (counts, trusted) => {
    // Seed runs are logged per batch; players' reports once a minute in sum, to keep the log short.
    if (trusted) return log.info('[reports] seed', counts);
    for (const [k, v] of Object.entries(counts)) reportTotals[k] = (reportTotals[k] ?? 0) + v;
  },
});
const reportLog = setInterval(() => {
  if (Object.values(reportTotals).every((v) => !v)) return;
  log.info('[reports] players', { ...reportTotals });
  for (const k of Object.keys(reportTotals)) reportTotals[k] = 0;
}, 60_000);
server.listen(config.port, config.host, () => log.info(`[http] listening on http://${config.host}:${config.port}`));

void refresh();
const timer = setInterval(() => void refresh(), config.listIntervalMs);
// Discord invites found in server names and server mod descriptions are confirmed with
// Discord one at a time (public endpoint, no key), slowly enough to stay clear of its limits.
const INVITE_STEP_MS = 1_500;
let inviteQueue: string[] = [];
let invitePausedUntil = 0;
let inviteBusy = false;
let invitesSinceSave = 0;
const inviteTimer = setInterval(() => {
  if (inviteBusy || Date.now() < invitePausedUntil) return;
  if (inviteQueue.length === 0) inviteQueue = dayz.discordInvitesDue(200);
  const code = inviteQueue.shift();
  if (!code) return;
  inviteBusy = true;
  void lookupInvite(code)
    .then((result) => {
      if (!result) return;
      if ('retryAfterMs' in result) {
        invitePausedUntil = Date.now() + result.retryAfterMs;
        inviteQueue.unshift(code);
        log.warn(`[discord] rate limited, pausing ${Math.round(result.retryAfterMs / 1000)} s`);
        return;
      }
      dayz.recordDiscordInvite(code, result.name, result.valid);
      // Saved every 40 checks, so a restart (e.g. tsx watch in development) keeps the progress.
      if (++invitesSinceSave >= 40 && !refreshing) {
        invitesSinceSave = 0;
        void saveState(dayz, 'dayz').catch((err) => log.warn('[discord] save failed:', (err as Error).message));
      }
    })
    .finally(() => {
      inviteBusy = false;
    });
}, INVITE_STEP_MS);

const pruner = db ? setInterval(() => void db.pruneStats().catch((err) => log.warn('[db] prune failed:', (err as Error).message)), 86_400_000) : null;

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  clearInterval(inviteTimer);
  clearInterval(reportLog);
  if (pruner) clearInterval(pruner);
  if (usageSaver) clearInterval(usageSaver);
  server.close();
  try {
    usage?.save();
  } catch (err) {
    log.error('[shutdown] could not save usage counts:', (err as Error).message);
  }
  for (const [game, store] of stores) {
    try {
      await saveState(store, game);
    } catch (err) {
      log.error('[shutdown] could not save state:', (err as Error).message);
    }
  }
  await db?.close().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
