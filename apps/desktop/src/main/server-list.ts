import { app } from 'electron';
import type { ServerListResponse } from '@gamehub/dayz-core';
import type { BrowseList } from '../shared/ipc';

/**
 * Base URL of the GameHub server list service. Overridable with GAMEHUB_API_URL;
 * the production URL is set once the domain is decided.
 */
declare const __GAMEHUB_RELEASE_API_URL__: string;

export function apiBaseUrl(): string | null {
  const fromEnv = process.env['GAMEHUB_API_URL']?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  if (!app.isPackaged) return 'http://127.0.0.1:8787';
  // Release builds get the URL baked in at build time (electron.vite.config.ts); https only.
  const baked = typeof __GAMEHUB_RELEASE_API_URL__ === 'string' ? __GAMEHUB_RELEASE_API_URL__.trim() : '';
  return /^https:\/\//.test(baked) ? baked.replace(/\/+$/, '') : null;
}

/** Fetches the server list with ETag revalidation so unchanged lists cost almost nothing. */
export class ServerListClient {
  private etag: string | null = null;
  private cached: ServerListResponse | null = null;

  async fetch(): Promise<ServerListResponse> {
    const base = apiBaseUrl();
    if (!base) throw new Error('The server list is not available in this build yet.');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.etag && this.cached) headers['If-None-Match'] = this.etag;
    const res = await fetch(`${base}/v1/servers`, { headers, signal: AbortSignal.timeout(15_000) });
    if (res.status === 304 && this.cached) return this.cached;
    if (!res.ok) throw new Error(`Server list returned HTTP ${res.status}`);
    const body = (await res.json()) as ServerListResponse;
    if (!Array.isArray(body.servers)) throw new Error('Server list has an unexpected format');
    this.cached = body;
    this.etag = res.headers.get('etag');
    return body;
  }
}

export function toBrowseList(list: ServerListResponse, installed: Set<string>): BrowseList {
  return {
    generatedAt: list.generatedAt,
    modNames: list.modNames ?? {},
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
          modIds: s.modIds,
          // Older API versions do not send the flag.
          passwordProtected: s.passwordProtected ?? null,
        },
      ];
    }),
  };
}
