/**
 * The launcher's own service on the VPS (https://app.gamehubdb.io): app updates and installers, the
 * website's download button, share links, the private download counter and Rust map previews.
 *
 * It has no server list of its own, no database and no Steam key: lists come from LauncherDB. The
 * full service (index.ts) stays on Mittwald for older versions of the app. See deploy/app-vps/README.md.
 */
import path from 'node:path';
import { createHttpServer } from './http.js';
import { ReleaseMirror } from './release-mirror.js';
import { ReleaseReader } from './releases.js';
import { RustMaps } from './rust-maps.js';
import { SharedServers } from './shared-servers.js';
import { ServerStore } from './store.js';
import { UsageStats } from './usage.js';

const log = {
  info: (...a: unknown[]) => console.log(new Date().toISOString(), ...a),
  warn: (...a: unknown[]) => console.warn(new Date().toISOString(), ...a),
};

const env = (name: string, fallback: string): string => process.env[name]?.trim() || fallback;
const dataDir = path.resolve(env('DATA_DIR', 'data'));
const updatesDir = path.join(dataDir, 'updates');

const mirror = new ReleaseMirror({
  updatesDir,
  publicUrl: env('PUBLIC_URL', 'https://app.gamehubdb.io'),
  sources: env('RELEASE_SOURCES', 'https://github.com/olliollio/gamehub/releases/latest/download,https://gamehub-api.ollio.de/updates/win')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  log,
});
const checkRelease = () => void mirror.check().catch((err) => log.warn('[release] check failed:', (err as Error).message));

// STATS_KEY (secret, at least 24 characters): turns on the private counter at /v1/stats?key=…
const statsKey = process.env['STATS_KEY']?.trim();
const usage = statsKey && statsKey.length >= 24 ? new UsageStats(path.join(dataDir, 'usage.json')) : null;
usage?.load();
if (!usage) log.info('[start] STATS_KEY not set: no download counts');

const rustMapsKey = process.env['RUSTMAPS_API_KEY']?.trim();
const shared = new SharedServers(env('LIST_URL', 'https://api.gamehubdb.io'), { log });

const server = createHttpServer(new ServerStore(dataDir, 0), {
  clientIpHeader: 'cf-connecting-ip', // reachable only through the Cloudflare tunnel, which sets it
  releases: new ReleaseReader(updatesDir),
  updatesDir,
  rustMaps: rustMapsKey ? new RustMaps({ apiKey: rustMapsKey, generatePerDay: Number(process.env['RUSTMAPS_GENERATE_PER_DAY']) || 40, log }) : null,
  usage,
  statsKey: usage ? statsKey : null,
  app: { shared: (game, address) => shared.get(game, address), health: () => ({ release: mirror.status }), home: 'https://www.gamehubdb.io/' },
});
const port = Number(env('PORT', '8787'));
server.listen(port, env('HOST', '127.0.0.1'), () => log.info(`[http] listening on port ${port}`));

checkRelease();
setInterval(checkRelease, 3 * 60_000).unref();
if (usage) setInterval(() => usage.save(), 60_000).unref();

let stopping = false;
function shutdown(): void {
  if (stopping) return;
  stopping = true;
  usage?.save();
  server.close(() => process.exit(0));
  // Somebody may still be downloading; do not wait for them for ever.
  setTimeout(() => process.exit(0), 8_000).unref();
  server.closeIdleConnections();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
