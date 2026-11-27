import { app, shell } from 'electron';
import type log from 'electron-log';
import { DAYZ_APP_ID, getModFsState, type UgcClient } from '@gamehub/dayz-core';
import type { DownloadProgress } from '../shared/ipc';
import { FakeWorkshop } from './fake-workshop';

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
  /** Message of the last failed Steamworks start, for the setup diagnosis. */
  lastError: string | null = null;
  /** Dev only: simulated downloads, see fake-workshop.ts. */
  private readonly fake = !app.isPackaged && process.env['GAMEHUB_FAKE_WORKSHOP'] === '1' ? new FakeWorkshop() : null;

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
      this.lastError = null;
      return true;
    } catch (err) {
      this.logger.warn('[Steamworks] unavailable:', (err as Error).message);
      this.lastError = (err as Error).message;
      this.client = null;
      return false;
    }
  }

  get ready(): boolean {
    return this.client !== null || this.fake !== null;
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

  /** The Steamworks UGC calls the download queue needs, or null while Steam is unavailable. */
  ugc(): UgcClient | null {
    if (this.fake) return this.fake;
    if (!this.init() || !this.client) return null;
    const w = this.client.workshop;
    return {
      subscribe: (id) => w.subscribe(id),
      download: (id, high) => w.download(id, high),
      state: (id) => w.state(id),
      downloadInfo: (id) => w.downloadInfo(id),
      installInfo: (id) => w.installInfo(id),
    };
  }

  /** Workshop ids the Steam user is subscribed to for DayZ, or null without Steam. */
  subscribedItems(): string[] | null {
    if (!this.client) return null;
    try {
      return this.client.workshop.getSubscribedItems().map(String);
    } catch (err) {
      this.logger.warn('[Steamworks] getSubscribedItems failed:', (err as Error).message);
      return null;
    }
  }

  /** EItemState flags of one item, or null without Steam. */
  itemState(workshopId: string): number | null {
    if (!this.client) return null;
    try {
      return this.client.workshop.state(BigInt(workshopId));
    } catch {
      return null;
    }
  }

  /** Unsubscribes; returns the ids Steam accepted. Steam deletes the files after GameHub quits. */
  async unsubscribe(workshopIds: string[]): Promise<string[]> {
    if (!this.init() || !this.client) return [];
    const workshop = this.client.workshop;
    const done: string[] = [];
    for (const id of workshopIds) {
      try {
        await workshop.unsubscribe(BigInt(id));
        done.push(id);
      } catch (err) {
        this.logger.warn(`[Steamworks] unsubscribe ${id} failed:`, (err as Error).message);
      }
    }
    return done;
  }
}
