import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type log from 'electron-log';
import { endpointKey, queryInfo, readDzsaData, type DzsaEndpoint } from '@gamehub/dayz-core';
import type { DzsaImportPreview, DzsaImportResult, SavedServer } from '../shared/ipc';
import type { SettingsStore } from './settings';
import { ServerListClient } from './server-list';

/**
 * Imports favourites and recently played servers from DZSA Launcher.
 *
 * DZSA stores query endpoints (ip:queryPort); GameHub needs the game port to join.
 * Each endpoint is resolved, cheapest first: DZSA's own server cache, the GameHub server
 * list, and finally a live A2S query (the server reports its game port). Servers that
 * answer none of these are offline and skipped.
 */
export class DzsaImporter {
  private readonly markerFile: string;

  constructor(
    private readonly settings: SettingsStore,
    private readonly logger: typeof log,
    userDataDir: string,
    /** Folder(s) to look for DZSA data in; the first with the newest settings.json wins. */
    private readonly dzsaDir?: string | readonly string[],
  ) {
    this.markerFile = path.join(userDataDir, 'dzsa-import.json');
  }

  preview(): DzsaImportPreview {
    const data = readDzsaData(this.dzsaDir);
    return {
      found: data.found,
      favourites: data.favourites.length,
      recent: data.recent.length,
      importedAt: this.importedAt(),
    };
  }

  async run(): Promise<DzsaImportResult> {
    const data = readDzsaData(this.dzsaDir);
    if (!data.found) return { favourites: 0, recent: 0, skipped: 0 };

    // GameHub's own list knows the game port of most populated servers.
    const fromList = new Map<string, { gamePort: number; name: string }>();
    try {
      const list = await new ServerListClient().fetch();
      for (const s of list.servers) {
        const [ip, port] = s.address.split(':');
        if (ip && port) fromList.set(endpointKey(ip, s.queryPort), { gamePort: Number(port), name: s.name });
      }
    } catch (err) {
      this.logger.warn('[DZSA] server list unavailable, resolving by query only:', (err as Error).message);
    }

    const endpoints = new Map<string, DzsaEndpoint>();
    for (const e of [...data.favourites, ...data.recent]) endpoints.set(endpointKey(e.ip, e.queryPort), e);
    const resolved = new Map<string, { gamePort: number; name: string }>();
    const pending = [...endpoints.entries()];
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(32, pending.length) }, async () => {
        while (next < pending.length) {
          const [key, e] = pending[next++]!;
          const hit = data.known.get(key) ?? fromList.get(key);
          if (hit) {
            resolved.set(key, hit);
            continue;
          }
          // One slower retry: the background ping sweep can make single UDP answers go missing.
          for (const timeoutMs of [2000, 4000]) {
            try {
              const info = await queryInfo(e.ip, e.queryPort, { timeoutMs });
              if (info.gamePort) resolved.set(key, { gamePort: info.gamePort, name: info.name });
              break;
            } catch {
              // no answer – retry once, then treat as offline
            }
          }
        }
      }),
    );

    const toSaved = (e: DzsaEndpoint, lastJoined?: number): SavedServer | null => {
      const r = resolved.get(endpointKey(e.ip, e.queryPort));
      if (!r) return null;
      return { host: e.ip, port: r.gamePort, queryPort: e.queryPort, ...(r.name ? { name: r.name.slice(0, 256) } : {}), ...(lastJoined ? { lastJoined } : {}) };
    };
    const favourites = data.favourites.map((e) => toSaved(e)).filter((s): s is SavedServer => !!s);
    const recent = data.recent.map((e) => toSaved(e, e.joined || undefined)).filter((s): s is SavedServer => !!s);
    const added = this.settings.importServers(favourites, recent);
    const skipped = endpoints.size - resolved.size;

    this.markImported();
    this.logger.info(`[DZSA] imported ${added.favorites} favourites, ${added.recent} recent, ${skipped} offline skipped`);
    return { favourites: added.favorites, recent: added.recent, skipped };
  }

  private importedAt(): number | null {
    try {
      const v = JSON.parse(readFileSync(this.markerFile, 'utf8')) as { importedAt?: unknown };
      return typeof v.importedAt === 'number' ? v.importedAt : null;
    } catch {
      return null;
    }
  }

  private markImported(): void {
    if (!existsSync(path.dirname(this.markerFile))) mkdirSync(path.dirname(this.markerFile), { recursive: true });
    writeFileSync(this.markerFile, JSON.stringify({ importedAt: Date.now() }));
  }
}
