import { shell } from 'electron';
import type log from 'electron-log';
import { DAYZ_APP_ID, getModFsState } from '@gamehub/dayz-core';
import type { DownloadProgress } from '../shared/ipc';

type SteamClient = ReturnType<typeof import('steamworks.js').init>;

// EItemState flags, see https://partner.steamgames.com/doc/api/ISteamUGC#EItemState
const STATE_INSTALLED = 4;
const STATE_NEEDS_UPDATE = 8;
const STATE_DOWNLOADING = 16;
const STATE_DOWNLOAD_PENDING = 32;

/**
 * Workshop downloads through the running Steam client (Steamworks). If Steam is not
 * running or the native module fails to load, GameHub falls back to opening the
 * Workshop pages in the Steam app so the user can subscribe by hand.
 */
export class SteamWorkshop {
  private client: SteamClient | null = null;

  constructor(private readonly logger: typeof log) {}

  init(): boolean {
    if (this.client) return true;
    // Lets developers run GameHub without Steam showing them as "playing DayZ".
    if (process.env['GAMEHUB_DISABLE_STEAMWORKS'] === '1') return false;
    try {
      // Loaded lazily: the native module throws when Steam is not running.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const steamworks = require('steamworks.js') as typeof import('steamworks.js');
      this.client = steamworks.init(Number(DAYZ_APP_ID));
      this.logger.info('[Steamworks] ready');
      return true;
    } catch (err) {
      this.logger.warn('[Steamworks] unavailable:', (err as Error).message);
      this.client = null;
      return false;
    }
  }

  get ready(): boolean {
    return this.client !== null;
  }

  async download(workshopIds: string[]): Promise<{ viaSteamApp: boolean }> {
    if (!this.init() || !this.client) {
      for (const id of workshopIds) await shell.openExternal(`steam://url/CommunityFilePage/${id}`);
      return { viaSteamApp: true };
    }
    const workshop = this.client.workshop;
    await Promise.all(
      workshopIds.map(async (id) => {
        const item = BigInt(id);
        try {
          await workshop.subscribe(item);
        } catch (err) {
          this.logger.warn(`[Steamworks] subscribe ${id} failed:`, (err as Error).message);
        }
        try {
          workshop.download(item, true);
        } catch {
          // download() is only a priority hint; subscribing already queues the item
        }
      }),
    );
    return { viaSteamApp: false };
  }

  progress(workshopIds: string[], libraries: string[]): DownloadProgress[] {
    return workshopIds.map((workshopId) => {
      const fallback = (): DownloadProgress => {
        const fs = getModFsState(workshopId, libraries);
        return { workshopId, state: fs?.state ?? 'unknown', bytesDone: 0, bytesTotal: 0 };
      };
      if (!this.client) return fallback();
      try {
        const item = BigInt(workshopId);
        const state = this.client.workshop.state(item);
        const info = this.client.workshop.downloadInfo(item);
        const bytesDone = info ? Number(info.current) : 0;
        const bytesTotal = info ? Number(info.total) : 0;
        if (state & (STATE_DOWNLOADING | STATE_DOWNLOAD_PENDING)) {
          return { workshopId, state: bytesDone > 0 ? 'downloading' : 'queued', bytesDone, bytesTotal };
        }
        if (state & STATE_INSTALLED && !(state & STATE_NEEDS_UPDATE)) {
          return { workshopId, state: 'installed', bytesDone: bytesTotal, bytesTotal };
        }
        return { workshopId, state: 'queued', bytesDone, bytesTotal };
      } catch {
        return fallback();
      }
    });
  }
}
