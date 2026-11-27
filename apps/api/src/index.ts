import type { Logger } from '@gamehub/dayz-core';
import { loadConfig } from './config.js';
import { crawlRound } from './crawler.js';
import { createHttpServer } from './http.js';
import { fetchPopulatedServers } from './steam-list.js';
import { ServerStore } from './store.js';

const log: Logger = {
  debug: () => {},
  info: (...a) => console.log(new Date().toISOString(), ...a),
  warn: (...a) => console.warn(new Date().toISOString(), ...a),
  error: (...a) => console.error(new Date().toISOString(), ...a),
};

const config = loadConfig();
const store = new ServerStore(config.dataDir, config.retentionMs);
store.load();
log.info(`[start] ${store.size} servers from snapshot`);

let refreshing = false;
async function refresh(): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  try {
    const entries = await fetchPopulatedServers(config.steamApiKey);
    store.applySteamList(entries);
    log.info(`[steam] ${entries.length} populated servers`);
    await crawlRound(store, { concurrency: config.crawlConcurrency, ttlMs: config.modListTtlMs }, log);
    store.save();
    log.info('[stats]', store.stats());
  } catch (err) {
    log.error('[refresh] failed:', (err as Error).message);
  } finally {
    refreshing = false;
  }
}

const server = createHttpServer(store, { trustProxy: process.env['TRUST_PROXY'] === '1' });
server.listen(config.port, config.host, () => log.info(`[http] listening on http://${config.host}:${config.port}`));

void refresh();
const timer = setInterval(() => void refresh(), config.listIntervalMs);

function shutdown(): void {
  clearInterval(timer);
  server.close();
  try {
    store.save();
  } catch (err) {
    log.error('[shutdown] could not save snapshot:', (err as Error).message);
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
