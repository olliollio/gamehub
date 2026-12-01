import { app, net } from 'electron';
import type { ServerListResponse } from '@gamehub/dayz-core';
import type { GameServerListResponse } from '@gamehub/games';
import type { BrowseList, BrowseServer } from '../shared/ipc';
import { parseGameServerList, parseServerList } from './server-list-schema';
import { ListHttpError, describeListFailure, hasInternet } from './list-errors';

/**
 * Base URL of the GameHub server list service. Overridable with GAMEHUB_API_URL in development;
 * the production URL is set once the domain is decided.
 */
declare const __GAMEHUB_RELEASE_API_URL__: string;

export function apiBaseUrl(): string | null {
  if (!app.isPackaged) {
    // Development only: installed builds always use the address baked in at build time.
    const fromEnv = process.env['GAMEHUB_API_URL']?.trim();
    return fromEnv ? fromEnv.replace(/\/+$/, '') : 'http://127.0.0.1:8787';
  }
  // Release builds get the URL baked in at build time (electron.vite.config.ts); https only.
  const baked = typeof __GAMEHUB_RELEASE_API_URL__ === 'string' ? __GAMEHUB_RELEASE_API_URL__.trim() : '';
  return /^https:\/\//.test(baked) ? baked.replace(/\/+$/, '') : null;
}

/** User-facing reason why a list fetch failed: offline, local API not started, service down … */
export function explainListFailure(err: unknown, game: string): Promise<string> {
  return describeListFailure(err, {
    game,
    baseUrl: apiBaseUrl() ?? '',
    internet: () => hasInternet(() => net.isOnline()),
  });
}

/** Fetches a server list with ETag revalidation so unchanged lists cost almost nothing. */
class CachedListClient<T> {
  private etag: string | null = null;
  private cached: T | null = null;

  constructor(
    private readonly path: string,
    private readonly parse: (raw: unknown) => T,
  ) {}

  async fetch(): Promise<T> {
    const base = apiBaseUrl();
    if (!base) throw new Error('The server list is not available in this build yet.');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.etag && this.cached) headers['If-None-Match'] = this.etag;
    const res = await fetch(`${base}${this.path}`, { headers, signal: AbortSignal.timeout(15_000) });
    if (res.status === 304 && this.cached) return this.cached;
    if (!res.ok) throw new ListHttpError(res.status);
    const body = this.parse(await res.json());
    this.cached = body;
    this.etag = res.headers.get('etag');
    return body;
  }
}

/** DayZ server list (`/v1/servers`, with mod lists). */
export class ServerListClient extends CachedListClient<ServerListResponse> {
  constructor() {
    super('/v1/servers', parseServerList);
  }
}

/** Server list of a game without client mods, e.g. Rust (`/v1/games/<game>/servers`). */
export class GameServerListClient extends CachedListClient<GameServerListResponse> {
  constructor(game: string) {
    super(`/v1/games/${encodeURIComponent(game)}/servers`, parseGameServerList);
  }
}

/** Browse rows for a game without client mods; DayZ-only columns stay empty. */
export function toGameBrowseList(list: GameServerListResponse): BrowseList {
  return {
    generatedAt: list.generatedAt,
    modNames: {},
    servers: list.servers.flatMap((s): BrowseServer[] => {
      const m = s.address.match(/^(.+):(\d+)$/);
      if (!m) return [];
      return [
        {
          address: s.address,
          host: m[1]!,
          port: Number(m[2]),
          queryPort: s.queryPort,
          name: s.name,
          map: s.map,
          players: s.players,
          maxPlayers: s.maxPlayers,
          queue: s.rust?.queue || null,
          perspective: null,
          gameTime: null,
          version: s.version,
          modded: s.rust?.modes.includes('modded') ?? false,
          modCount: null,
          missingMods: null,
          modIds: null,
          passwordProtected: null,
          rust: s.rust,
        },
      ];
    }),
  };
}

/** Bytes still to download for a server's mods; null when the mod list or a needed size is unknown. */
export function missingBytes(modIds: string[] | null, installed: Set<string>, sizes: Record<string, number>): number | null {
  if (!modIds) return null;
  let total = 0;
  for (const id of modIds) {
    if (installed.has(id)) continue;
    const size = sizes[id];
    if (size === undefined) return null;
    total += size;
  }
  return total;
}

export function toBrowseList(list: ServerListResponse, installed: Set<string>): BrowseList {
  const sizes = list.modSizes ?? {};
  return {
    generatedAt: list.generatedAt,
    modNames: list.modNames ?? {},
    modSizes: sizes,
    servers: list.servers.flatMap((s) => {
      const m = s.address.match(/^(.+):(\d+)$/);
      if (!m) return [];
      return [
        {
          address: s.address,
          host: m[1]!,
          port: Number(m[2]),
          queryPort: s.queryPort,
          name: s.name,
          map: s.map,
          players: s.players,
          maxPlayers: s.maxPlayers,
          queue: s.queue,
          perspective: s.perspective,
          gameTime: s.gameTime,
          version: s.version,
          modded: s.modded,
          modCount: s.modIds ? s.modIds.length : null,
          missingMods: s.modIds ? s.modIds.filter((id) => !installed.has(id)).length : null,
          missingBytes: missingBytes(s.modIds, installed, sizes),
          modIds: s.modIds,
          // Older API versions do not send the flag.
          passwordProtected: s.passwordProtected ?? null,
          discord: s.discord ?? null,
        },
      ];
    }),
  };
}
