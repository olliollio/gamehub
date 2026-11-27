import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Reader for DZSA Launcher data, so players can bring their favourites and history.
 *
 * DZSA keeps everything in %LOCALAPPDATA%\DZSALauncher\data:
 * - settings.json: `favourites` [{ip, port}], `latestjoined` [{joined, endpoint:{ip, port}}],
 *   `ingamename`. The ports there are Steam QUERY ports, not game ports.
 * - dayz-servers.json: DZSA's cached server list with `endpoint` (query) and `gamePort`,
 *   used to translate query ports into game ports where it has the server.
 * Passwords stored by DZSA (`lastpassword`) are deliberately ignored.
 */

export interface DzsaEndpoint {
  ip: string;
  queryPort: number;
}

export interface DzsaRecent extends DzsaEndpoint {
  /** Unix ms of the last join. */
  joined: number;
}

export interface DzsaData {
  found: boolean;
  dir: string | null;
  favourites: DzsaEndpoint[];
  recent: DzsaRecent[];
  profileName: string | null;
  /** `ip:queryPort` → game port and name, from DZSA's server cache. */
  known: Map<string, { gamePort: number; name: string }>;
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export const endpointKey = (ip: string, port: number): string => `${ip}:${port}`;

export function defaultDzsaDir(): string | null {
  const base = process.env['LOCALAPPDATA'];
  return base ? path.join(base, 'DZSALauncher', 'data') : null;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function toEndpoint(raw: unknown): DzsaEndpoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { ip?: unknown; port?: unknown };
  const ip = typeof r.ip === 'string' ? r.ip.trim() : '';
  const port = Number(r.port);
  if (!IPV4.test(ip) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { ip, queryPort: port };
}

function dedupe<T extends DzsaEndpoint>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((e) => {
    const k = endpointKey(e.ip, e.queryPort);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Parses DZSA's settings.json content (exported for tests). */
export function parseDzsaSettings(raw: unknown): Pick<DzsaData, 'favourites' | 'recent' | 'profileName'> {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const favourites = dedupe((Array.isArray(s['favourites']) ? s['favourites'] : []).map(toEndpoint).filter((e): e is DzsaEndpoint => !!e));
  const recent: DzsaRecent[] = [];
  for (const entry of Array.isArray(s['latestjoined']) ? s['latestjoined'] : []) {
    const e = entry as { joined?: unknown; endpoint?: unknown };
    const endpoint = toEndpoint(e?.endpoint);
    const joined = typeof e?.joined === 'string' ? Date.parse(e.joined) : NaN;
    if (endpoint) recent.push({ ...endpoint, joined: Number.isFinite(joined) ? joined : 0 });
  }
  recent.sort((a, b) => b.joined - a.joined);
  const name = typeof s['ingamename'] === 'string' ? s['ingamename'].trim() : '';
  return { favourites, recent: dedupe(recent), profileName: name ? name.slice(0, 64) : null };
}

/** Parses DZSA's dayz-servers.json content into a query endpoint → game port map (exported for tests). */
export function parseDzsaServerCache(raw: unknown): DzsaData['known'] {
  const known: DzsaData['known'] = new Map();
  if (!Array.isArray(raw)) return known;
  for (const entry of raw) {
    const e = entry as { endpoint?: unknown; gamePort?: unknown; name?: unknown };
    const endpoint = toEndpoint(e?.endpoint);
    const gamePort = Number(e?.gamePort);
    if (!endpoint || !Number.isInteger(gamePort) || gamePort < 1 || gamePort > 65535) continue;
    known.set(endpointKey(endpoint.ip, endpoint.queryPort), { gamePort, name: typeof e.name === 'string' ? e.name.slice(0, 256) : '' });
  }
  return known;
}

export function readDzsaData(dir: string | null = defaultDzsaDir()): DzsaData {
  const empty: DzsaData = { found: false, dir, favourites: [], recent: [], profileName: null, known: new Map() };
  if (!dir) return empty;
  const settings = readJson(path.join(dir, 'settings.json'));
  if (!settings) return empty;
  return {
    found: true,
    dir,
    ...parseDzsaSettings(settings),
    known: parseDzsaServerCache(readJson(path.join(dir, 'dayz-servers.json'))),
  };
}
