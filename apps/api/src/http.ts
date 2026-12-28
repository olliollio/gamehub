import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { GAMES, isGameId, type GameId } from '@gamehub/games';
import type { ReleaseReader } from './releases.js';
import type { BaseStore, ServerStore } from './store.js';
import { SHARE_PAGE_CSP, sharePage, type SharedServer } from './share.js';
import type { ListedServer } from './shared-servers.js';
import type { PublicServer } from '@gamehub/dayz-core';
import { isSeedToken, MAX_BODY_BYTES, parseReports, ReporterIds, ReportQuota } from './reports.js';
import type { ReportOutcome } from './store.js';
import { validMapRequest, type RustMaps } from './rust-maps.js';
import { isStatsKey, usagePage, type UsageStats } from './usage.js';

const RATE_LIMIT = 120; // requests per minute and client IP
const WINDOW_MS = 60_000;

export interface HttpOptions {
  /** Read the client IP from X-Forwarded-For (only behind a trusted reverse proxy). */
  trustProxy?: boolean;
  /** Header with the client IP that the proxy in front sets itself (Cloudflare: `cf-connecting-ip`). */
  clientIpHeader?: string;
  now?: () => number;
  /** Serves the latest desktop release (`/v1/app/latest`, `/download/windows`). */
  releases?: ReleaseReader;
  /**
   * Folder with the update files (`win/latest.json`, `win/GameHub-Setup-<version>.exe`), served at
   * `/updates/win/...`. Needed where no web server in front serves them (Mittwald); behind Caddy it
   * stays unset and Caddy serves the folder itself.
   */
  updatesDir?: string | null;
  /** Key of the seed script (SEED_TOKEN): its mod lists are taken as they are. */
  seedToken?: string | null;
  /** Server entries a player's network may report per hour (default {@link ReportQuota}). */
  reportQuota?: ReportQuota;
  /** Called after each report batch (logging). */
  onReports?: (counts: Record<ReportOutcome | 'invalid', number>, trusted: boolean) => void;
  /** Rust map previews from RustMaps.com (`/v1/games/rust/map`); off without a RustMaps key. */
  rustMaps?: RustMaps | null;
  /** Download and usage counts; read at `/v1/stats?key=<statsKey>` (off without a key). */
  usage?: UsageStats | null;
  statsKey?: string | null;
  /**
   * The launcher's service on the VPS (app.ts): no server lists here. Share pages ask `shared`
   * (LauncherDB). Mod lists the app sends are answered with 200 and dropped: the app passes them on to
   * LauncherDB only after this service took them, so an error here would cut LauncherDB off as well.
   */
  app?: { shared: (game: GameId, address: string) => Promise<ListedServer | null>; health: () => object; home: string };
}

const REPORT_PATH = /^\/v1\/(?:games\/dayz\/)?servers\/mods$/;

/** Only these names are served from the update folder: no paths, no dotfiles. */
const UPDATE_FILE = /^\/updates\/win\/([\w+-][\w.+-]*\.(?:exe|json))$/;

/** One store per game; `/v1/servers` without a game stays an alias for DayZ. */
export type GameStores = Partial<Record<GameId, BaseStore<unknown>>> & { dayz: ServerStore };

export function createHttpServer(storeOrStores: ServerStore | GameStores, options: HttpOptions = {}): Server {
  const stores: GameStores = 'listResponse' in storeOrStores ? { dayz: storeOrStores } : storeOrStores;
  const now = options.now ?? Date.now;
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const reporters = new ReporterIds();
  const quota = options.reportQuota ?? new ReportQuota(undefined, now);

  const clientIp = (req: IncomingMessage): string => {
    const own = options.clientIpHeader ? req.headers[options.clientIpHeader] : undefined;
    if (typeof own === 'string' && own) return own;
    if (options.trustProxy) {
      const fwd = req.headers['x-forwarded-for'];
      const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
      if (first) return first;
    }
    return req.socket.remoteAddress ?? 'unknown';
  };

  const limited = (ip: string): boolean => {
    const t = now();
    const bucket = buckets.get(ip);
    if (!bucket || bucket.resetAt <= t) {
      buckets.set(ip, { count: 1, resetAt: t + WINDOW_MS });
      if (buckets.size > 50_000) for (const [k, b] of buckets) if (b.resetAt <= t) buckets.delete(k);
      return false;
    }
    return ++bucket.count > RATE_LIMIT;
  };

  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
    res.end(data);
  };

  return createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    const url = new URL(req.url ?? '/', 'http://localhost');
    const reportRoute = REPORT_PATH.test(url.pathname);
    if (reportRoute ? req.method !== 'POST' : req.method !== 'GET' && req.method !== 'HEAD') {
      return send(res, 405, { error: 'method not allowed' }, { Allow: reportRoute ? 'POST' : 'GET, HEAD' });
    }
    if (limited(clientIp(req))) return send(res, 429, { error: 'too many requests' }, { 'Retry-After': '60' });

    // Mod lists the desktop app read from servers (the service itself may not reach them by UDP).
    if (reportRoute) {
      const trusted = isSeedToken(req.headers['authorization'], options.seedToken ?? null);
      if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) return send(res, 415, { error: 'expected JSON' });
      const declared = Number(req.headers['content-length'] ?? 0);
      if (declared > MAX_BODY_BYTES) return send(res, 413, { error: 'too large' }, { Connection: 'close' });
      const chunks: Buffer[] = [];
      let size = 0;
      let aborted = false;
      req.on('data', (chunk: Buffer) => {
        if (aborted) return;
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          aborted = true;
          send(res, 413, { error: 'too large' }, { Connection: 'close' });
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (aborted) return;
        let body: unknown;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return send(res, 400, { error: 'invalid JSON' });
        }
        const parsed = parseReports(body);
        if (!parsed) return send(res, 400, { error: 'expected { reports: [...] } with at most 200 entries' });
        if (options.app) return send(res, 200, { accepted: 0, confirmed: 0, pending: 0, rejected: 0, unknown: 0, invalid: parsed.invalid });
        const reporter = reporters.id(clientIp(req));
        if (!trusted && !quota.take(reporter, parsed.reports.length + parsed.invalid)) {
          return send(res, 429, { error: 'too many reports' }, { 'Retry-After': '900' });
        }
        const counts: Record<ReportOutcome | 'invalid', number> = { accepted: 0, confirmed: 0, pending: 0, rejected: 0, unknown: 0, invalid: parsed.invalid };
        for (const report of parsed.reports) counts[stores.dayz.reportMods(report, { id: reporter, trusted })]++;
        options.onReports?.(counts, trusted);
        return send(res, 200, counts);
      });
      req.on('error', () => res.destroy());
      return;
    }

    if (options.app && url.pathname === '/') {
      res.writeHead(302, { Location: options.app.home });
      return res.end();
    }

    if (url.pathname === '/health') {
      if (options.app) return send(res, 200, { ok: true, ...options.app.health() });
      const games = Object.fromEntries(Object.entries(stores).map(([id, s]) => [id, s!.stats()]));
      return send(res, 200, { ok: true, ...stores.dayz.stats(), games });
    }

    if (url.pathname === '/v1/stats') {
      if (!options.usage || !isStatsKey(url.searchParams.get('key'), options.statsKey ?? null)) return send(res, 404, { error: 'not found' });
      const summary = options.usage.summary();
      if (url.searchParams.get('format') === 'json') return send(res, 200, summary);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
      return res.end(req.method === 'HEAD' ? undefined : usagePage(summary));
    }

    if (url.pathname === '/v1/app/latest' || url.pathname === '/download/windows') {
      // The download page may live on another domain (ollio.de/gamehub) and asks for the version.
      if (url.pathname === '/v1/app/latest') res.setHeader('Access-Control-Allow-Origin', '*');
      void (options.releases?.latest() ?? Promise.resolve(null)).then(
        (release) => {
          if (!release) return send(res, 404, { error: 'no release yet' });
          if (url.pathname === '/v1/app/latest') return send(res, 200, release, { 'Cache-Control': 'public, max-age=60' });
          if (req.method === 'GET') options.usage?.record('download', clientIp(req));
          res.writeHead(302, { Location: release.url, 'Cache-Control': 'no-store' });
          res.end();
        },
        () => send(res, 500, { error: 'internal error' }),
      );
      return;
    }

    const updateFile = options.updatesDir ? url.pathname.match(UPDATE_FILE)?.[1] : undefined;
    if (updateFile) {
      const file = path.join(options.updatesDir!, 'win', updateFile);
      void stat(file).then(
        (info) => {
          if (!info.isFile()) return send(res, 404, { error: 'not found' });
          const json = updateFile.endsWith('.json');
          res.writeHead(200, {
            'Content-Type': json ? 'application/json; charset=utf-8' : 'application/octet-stream',
            'Content-Length': String(info.size),
            // latest.json must be read fresh; an installer's name carries its version and never changes.
            'Cache-Control': json ? 'no-cache' : 'public, max-age=604800',
            // Cloudflare would keep .exe files and answer by itself: then installers would not be counted.
            'Cloudflare-CDN-Cache-Control': 'no-store',
          });
          if (req.method === 'HEAD') return res.end();
          options.usage?.record(json ? 'updateCheck' : 'installer', clientIp(req));
          createReadStream(file)
            .on('error', () => res.destroy())
            .pipe(res);
        },
        () => send(res, 404, { error: 'not found' }),
      );
      return;
    }

    // Shared server link: a card in Discord & co., a page with "Open in GameHub" in the browser.
    const shared = url.pathname.match(/^\/s\/(?:([a-z0-9]{2,8})\/)?(\d{1,3}(?:\.\d{1,3}){3}:\d{1,5})\/?$/);
    if (shared && (shared[1] === undefined || (isGameId(shared[1]) && shared[1] !== 'dayz'))) {
      const game: GameId = (shared[1] as GameId | undefined) ?? 'dayz';
      const address = shared[2]!;
      const page = (server: PublicServer | SharedServer | null) => {
        const html = sharePage(address, server, game);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': SHARE_PAGE_CSP,
          'Referrer-Policy': 'no-referrer',
          'Cache-Control': 'public, max-age=60',
        });
        res.end(req.method === 'HEAD' ? undefined : html);
      };
      if (!options.app) return page((stores[game]?.getPublic(address) ?? null) as PublicServer | SharedServer | null);
      void options.app.shared(game, address).then(page, () => page(null));
      return;
    }

    // Rust map preview by size + seed: picture links from RustMaps.com.
    if (url.pathname === '/v1/games/rust/map') {
      const size = Number(url.searchParams.get('size'));
      const seed = Number(url.searchParams.get('seed'));
      if (!validMapRequest(size, seed)) return send(res, 400, { error: 'size 1000-6000 and seed > 0 needed' });
      if (!options.rustMaps) return send(res, 200, { state: 'unavailable', size, seed });
      void options.rustMaps.preview(size, seed).then(
        (preview) => send(res, 200, preview, { 'Cache-Control': preview.state === 'ready' ? 'public, max-age=3600' : 'no-store' }),
        () => send(res, 500, { error: 'internal error' }),
      );
      return;
    }

    if (options.app) return send(res, 404, { error: 'not found' });

    if (url.pathname === '/v1/games') {
      return send(
        res,
        200,
        Object.keys(stores).map((id) => ({ ...GAMES[id as GameId], servers: stores[id as GameId]!.stats().servers })),
      );
    }

    // /v1/servers[/addr] (DayZ, kept for older clients) or /v1/games/<game>/servers[/addr]
    const route = url.pathname.match(/^\/v1\/(?:games\/([a-z0-9-]+)\/)?servers(?:\/([\d.]+:\d{1,5}))?$/);
    if (!route) return send(res, 404, { error: 'not found' });
    const gameId = route[1] ?? 'dayz';
    const store = isGameId(gameId) ? stores[gameId] : undefined;
    if (!store) return send(res, 404, { error: 'unknown game' });

    if (!route[2]) {
      const list = store.listResponse();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8',
        ETag: list.etag,
        'Cache-Control': 'public, max-age=60',
        Vary: 'Accept-Encoding',
      };
      if (req.headers['if-none-match'] === list.etag) {
        res.writeHead(304, headers);
        return res.end();
      }
      const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
      res.writeHead(200, gzip ? { ...headers, 'Content-Encoding': 'gzip' } : headers);
      return res.end(req.method === 'HEAD' ? undefined : gzip ? list.gzip : list.body);
    }

    const server = store.getPublic(route[2]);
    return server ? send(res, 200, server) : send(res, 404, { error: 'unknown server' });
  });
}
