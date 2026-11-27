import type { Logger } from '@gamehub/dayz-core';
import { GAMES } from '@gamehub/games';
import { loadConfig } from './config.js';
import { crawlRound } from './crawler.js';
import { createHttpServer } from './http.js';
import { fetchPopulatedServers } from './steam-list.js';
import { RustStore, ServerStore } from './store.js';

const log: Logger = {
  debug: () => {},
  info: (...a) => console.log(new Date().toISOString(), ...a),
  warn: (...a) => console.warn(new Date().toISOString(), ...a),
  error: (...a) => console.error(new Date().toISOString(), ...a),
};

const config = loadConfig();
const dayz = new ServerStore(config.dataDir, config.retentionMs);
// DayZ keeps its original snapshot name so existing data survives the upgrade.
// Further games are prepared but switched off until their desktop adapter exists (GAMES=dayz,rust).
const enabled = new Set((process.env['GAMES'] ?? 'dayz').split(',').map((g) => g.trim()));
const rust = enabled.has('rust') ? new RustStore(config.dataDir, config.retentionMs, Date.now, 'rust.json') : null;
dayz.load();
rust?.load();
log.info(`[start] ${dayz.size} DayZ servers from snapshot${rust ? `, ${rust.size} Rust` : ''}`);

let refreshing = false;
async function refresh(): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  try {
    // DayZ: Steam list + mod-list crawl
    try {
      const entries = await fetchPopulatedServers(config.steamApiKey, GAMES.dayz.steamAppId);
      dayz.applySteamList(entries);
      log.info(`[dayz] ${entries.length} populated servers`);
      await crawlRound(dayz, { concurrency: config.crawlConcurrency, ttlMs: config.modListTtlMs }, log);
      dayz.save();
    } catch (err) {
      log.error('[dayz] refresh failed:', (err as Error).message);
    }
    // Rust: everything comes from the Steam list tags, nothing to crawl
    if (rust) {
      try {
        const entries = await fetchPopulatedServers(config.steamApiKey, GAMES.rust.steamAppId);
        rust.applySteamList(entries);
        log.info(`[rust] ${entries.length} populated servers`);
        rust.save();
      } catch (err) {
        log.error('[rust] refresh failed:', (err as Error).message);
      }
    }
    log.info('[stats]', { dayz: dayz.stats(), ...(rust ? { rust: rust.stats() } : {}) });
  } finally {
    refreshing = false;
  }
}

const server = createHttpServer(rust ? { dayz, rust } : { dayz }, { trustProxy: process.env['TRUST_PROXY'] === '1' });
server.listen(config.port, config.host, () => log.info(`[http] listening on http://${config.host}:${config.port}`));

void refresh();
const timer = setInterval(() => void refresh(), config.listIntervalMs);

function shutdown(): void {
  clearInterval(timer);
  server.close();
  for (const store of rust ? [dayz, rust] : [dayz]) {
    try {
      store.save();
    } catch (err) {
      log.error('[shutdown] could not save snapshot:', (err as Error).message);
    }
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
