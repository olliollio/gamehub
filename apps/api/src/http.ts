import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { ServerStore } from './store.js';

const RATE_LIMIT = 120; // requests per minute and client IP
const WINDOW_MS = 60_000;

export interface HttpOptions {
  /** Read the client IP from X-Forwarded-For (only behind a trusted reverse proxy). */
  trustProxy?: boolean;
  now?: () => number;
}

export function createHttpServer(store: ServerStore, options: HttpOptions = {}): Server {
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

    if (url.pathname === '/health') return send(res, 200, { ok: true, ...store.stats() });

    if (url.pathname === '/v1/servers') {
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

    const detail = url.pathname.match(/^\/v1\/servers\/([\d.]+:\d{1,5})$/);
    if (detail) {
      const server = store.getPublic(detail[1]!);
      return server ? send(res, 200, server) : send(res, 404, { error: 'unknown server' });
    }

    return send(res, 404, { error: 'not found' });
  });
}
