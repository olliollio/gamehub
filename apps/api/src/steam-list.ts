import { DAYZ_APP_ID } from '@gamehub/dayz-core';

const ENDPOINT = 'https://api.steampowered.com/IGameServersService/GetServerList/v1/';
/** Steam caps a single response at 10 000 entries; we only ask for populated servers, which stay well below. */
const LIMIT = 20_000;

export interface SteamServerEntry {
  ip: string;
  queryPort: number;
  gamePort: number;
  steamId: string;
  name: string;
  map: string;
  players: number;
  maxPlayers: number;
  version: string;
  keywords: string[];
  secure: boolean;
}

export function parseSteamServer(raw: unknown): SteamServerEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const s = raw as Record<string, unknown>;
  const addr = typeof s.addr === 'string' ? s.addr : '';
  const m = addr.match(/^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/);
  const gamePort = Number(s.gameport);
  if (!m || !Number.isInteger(gamePort) || gamePort <= 0 || gamePort > 65535) return null;
  if (Number(s.appid) !== Number(DAYZ_APP_ID)) return null;
  return {
    ip: m[1]!,
    queryPort: Number(m[2]),
    gamePort,
    steamId: String(s.steamid ?? ''),
    name: String(s.name ?? '').slice(0, 256),
    map: String(s.map ?? '').slice(0, 64),
    players: Math.max(0, Number(s.players) || 0),
    maxPlayers: Math.max(0, Number(s.max_players) || 0),
    version: String(s.version ?? '').slice(0, 32),
    keywords: String(s.gametype ?? '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean)
      .slice(0, 64),
    secure: Boolean(s.secure),
  };
}

/**
 * Populated DayZ servers from the Steam Web API. Empty servers are left out on purpose:
 * there are tens of thousands of private/test instances; servers that were populated
 * recently are kept by the store instead.
 */
export async function fetchPopulatedServers(apiKey: string, fetchImpl: typeof fetch = fetch): Promise<SteamServerEntry[]> {
  const url = new URL(ENDPOINT);
  url.searchParams.set('key', apiKey);
  url.searchParams.set('filter', ['', 'appid', DAYZ_APP_ID, 'empty', '1'].join('\\'));
  url.searchParams.set('limit', String(LIMIT));
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Steam server list: HTTP ${res.status}`);
  const json = (await res.json()) as { response?: { servers?: unknown[] } };
  const list = json.response?.servers;
  if (!Array.isArray(list)) throw new Error('Steam server list: unexpected response');
  return list.map(parseSteamServer).filter((s): s is SteamServerEntry => s !== null);
}
