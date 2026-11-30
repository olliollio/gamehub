import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { GAMES, isGameId, type GameId } from '@gamehub/games';
import type { ReleaseReader } from './releases.js';
import type { BaseStore, ServerStore } from './store.js';

const RATE_LIMIT = 120; // requests per minute and client IP
const WINDOW_MS = 60_000;

export interface HttpOptions {
  /** Read the client IP from X-Forwarded-For (only behind a trusted reverse proxy). */
  trustProxy?: boolean;
  now?: () => number;
  /** Serves the latest desktop release (`/v1/app/latest`, `/download/windows`). */
  releases?: ReleaseReader;
}

/** One store per game; `/v1/servers` without a game stays an alias for DayZ. */
export type GameStores = Partial<Record<GameId, BaseStore<unknown>>> & { dayz: ServerStore };

export function createHttpServer(storeOrStores: ServerStore | GameStores, options: HttpOptions = {}): Server {
  const stores: GameStores = 'listResponse' in storeOrStores ? { dayz: storeOrStores } : storeOrStores;
  const now = options.now ?? Date.now;
  const buckets = new Map<string, { count: number; resetAt: number }>();

  const clientIp = (req: IncomingMessage): string => {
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
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' }, { Allow: 'GET, HEAD' });
    if (limited(clientIp(req))) return send(res, 429, { error: 'too many requests' }, { 'Retry-After': '60' });

    const url = new URL(req.url ?? '/', 'http://localhost');

    if (url.pathname === '/health') {
      const games = Object.fromEntries(Object.entries(stores).map(([id, s]) => [id, s!.stats()]));
      return send(res, 200, { ok: true, ...stores.dayz.stats(), games });
    }

    if (url.pathname === '/v1/app/latest' || url.pathname === '/download/windows') {
      void (options.releases?.latest() ?? Promise.resolve(null)).then(
        (release) => {
          if (!release) return send(res, 404, { error: 'no release yet' });
          if (url.pathname === '/v1/app/latest') return send(res, 200, release, { 'Cache-Control': 'public, max-age=60' });
          res.writeHead(302, { Location: release.url, 'Cache-Control': 'no-store' });
          res.end();
        },
        () => send(res, 500, { error: 'internal error' }),
      );
      return;
    }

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
