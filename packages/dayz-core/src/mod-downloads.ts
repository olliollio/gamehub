import { isWorkshopId } from './constants.js';
import type { Logger } from './logger.js';
import { silentLogger } from './logger.js';

/** EItemState flags, see https://partner.steamgames.com/doc/api/ISteamUGC#EItemState */
export const UGC_STATE = {
  SUBSCRIBED: 1,
  INSTALLED: 4,
  NEEDS_UPDATE: 8,
  DOWNLOADING: 16,
  DOWNLOAD_PENDING: 32,
} as const;

/** The part of steamworks.js' `workshop` namespace the queue needs. Injected so it can be tested. */
export interface UgcClient {
  subscribe(itemId: bigint): Promise<void>;
  download(itemId: bigint, highPriority: boolean): boolean;
  state(itemId: bigint): number;
  downloadInfo(itemId: bigint): { current: bigint; total: bigint } | null;
  installInfo(itemId: bigint): { folder: string; sizeOnDisk: bigint; timestamp: number } | null;
}

export type DownloadState = 'queued' | 'downloading' | 'done' | 'failed' | 'skipped';

export interface DownloadItem {
  workshopId: string;
  name: string | null;
  /** `install` = not on disk when it started, `update` = files were there already. Null until started. */
  kind: 'install' | 'update' | null;
  /** Join downloads jump the queue and pause everything else. */
  priority: boolean;
  state: DownloadState;
  bytesDone: number;
  bytesTotal: number;
  /** Bytes per second, smoothed. 0 when unknown. */
  speed: number;
  /** Seconds left at the current speed, null when unknown. */
  etaSeconds: number | null;
  addedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** Why it failed, or a note on how it finished (e.g. Steam had no new files). */
  message: string | null;
}

export interface DownloadQueueSnapshot {
  items: DownloadItem[];
  active: number;
  queued: number;
  failed: number;
  /** Bytes still to fetch for active and queued items, as far as Steam has told us. */
  bytesRemaining: number;
  /** Combined speed of active items, bytes per second. */
  speed: number;
}

export type QueueAction = 'skip' | 'remove' | 'retry' | 'prioritize' | 'clearFinished' | 'clearQueue' | 'retryFailed';

export interface DownloadQueueOptions {
  /** Returns the Steam client, or null while Steam is not available. */
  getClient: () => UgcClient | null;
  /** Called once per finished item (successfully installed or confirmed up to date). */
  onFinished?: (item: DownloadItem) => void;
  now?: () => number;
  logger?: Logger;
  /** Items handed to Steam at once. Steam fetches one at a time; the second is pre-queued so there is no gap. */
  maxActive?: number;
  timing?: Partial<typeof DEFAULT_TIMING>;
}

/**
 * Timeouts of the queue. The interplay matters:
 * - Steam reports an outdated mod as INSTALLED straight away, so an update only counts as done when
 *   Steam showed activity and the install timestamp moved, or when two requests in a row stayed
 *   completely quiet (a Workshop edit that changed no files: Steam has nothing to fetch).
 * - A request Steam silently dropped also stays quiet, which is why the second request is needed
 *   before "no new files" is believed.
 */
export const DEFAULT_TIMING = {
  /** How long a first request may stay quiet before it is repeated. */
  quietRetriggerMs: 15_000,
  /** Quiet time after the repeated request before an update counts as "no new files". */
  quietAfterRetriggerMs: 15_000,
  /** Re-ask Steam while an item is waiting or stalled. */
  reRequestEveryMs: 15_000,
  /** Give up when Steam showed no progress for this long. */
  failAfterNoProgressMs: 10 * 60_000,
  /** An update whose download finished but whose timestamp did not move is accepted after this. */
  settleMs: 10_000,
};

interface Tracking {
  baselineTimestamp: number;
  firstRequestAt: number;
  lastRequestAt: number;
  requests: number;
  sawActivity: boolean;
  lastProgressAt: number;
  activityEndedAt: number | null;
  lastBytes: number;
  lastBytesAt: number;
}

const toBig = (id: string): bigint => BigInt(id);

/**
 * Download queue for Workshop mods. GameHub decides what Steam fetches and in which order: an item
 * is only subscribed/requested when it reaches the front, so skip, reorder and priority mean
 * something. Call `tick()` about once a second while `busy` is true.
 */
export class DownloadQueue {
  private items: DownloadItem[] = [];
  private readonly tracking = new Map<string, Tracking>();
  private readonly getClient: () => UgcClient | null;
  private readonly now: () => number;
  private readonly log: Logger;
  private readonly maxActive: number;
  private readonly t: typeof DEFAULT_TIMING;

  constructor(private readonly options: DownloadQueueOptions) {
    this.getClient = options.getClient;
    this.now = options.now ?? Date.now;
    this.log = options.logger ?? silentLogger;
    this.maxActive = options.maxActive ?? 2;
    this.t = { ...DEFAULT_TIMING, ...options.timing };
  }

  /** True while something is downloading or waiting. */
  get busy(): boolean {
    return this.items.some((i) => i.state === 'queued' || i.state === 'downloading');
  }

  /**
   * Adds mods. Ids already waiting or downloading are not added twice; a priority request moves
   * them to the front. Finished, failed or skipped entries of the same id are replaced.
   */
  enqueue(entries: Array<{ workshopId: string; name?: string | null }>, opts: { priority?: boolean } = {}): void {
    const priority = opts.priority ?? false;
    const added: DownloadItem[] = [];
    for (const entry of entries) {
      if (!isWorkshopId(entry.workshopId)) continue;
      const existing = this.items.find((i) => i.workshopId === entry.workshopId);
      if (existing && (existing.state === 'queued' || existing.state === 'downloading')) {
        if (priority && !existing.priority) {
          existing.priority = true;
          if (existing.state === 'queued') this.moveToFront(existing);
        }
        if (entry.name && !existing.name) existing.name = entry.name;
        continue;
      }
      if (existing) this.drop(existing.workshopId);
      if (added.some((a) => a.workshopId === entry.workshopId)) continue;
      added.push(this.newItem(entry.workshopId, entry.name ?? null, priority));
    }
    if (priority) {
      this.items.splice(this.frontIndex(), 0, ...added);
    } else {
      this.items.push(...added);
    }
  }

  act(action: QueueAction, workshopId?: string): void {
    const item = workshopId ? this.items.find((i) => i.workshopId === workshopId) : undefined;
    switch (action) {
      case 'skip':
        if (item && (item.state === 'queued' || item.state === 'downloading')) {
          this.finish(item, 'skipped', item.state === 'downloading' ? 'Skipped. Steam may still finish it in the background.' : null);
        }
        break;
      case 'remove':
        if (item && item.state !== 'downloading') this.drop(item.workshopId);
        break;
      case 'retry':
        if (item && (item.state === 'failed' || item.state === 'skipped')) this.requeue(item);
        break;
      case 'retryFailed':
        for (const i of this.items.filter((x) => x.state === 'failed')) this.requeue(i);
        break;
      case 'prioritize':
        if (item && item.state === 'queued') this.moveToFront(item);
        break;
      case 'clearFinished':
        this.items = this.items.filter((i) => i.state !== 'done' && i.state !== 'skipped');
        break;
      case 'clearQueue':
        this.items = this.items.filter((i) => i.state !== 'queued');
        break;
    }
  }

  /** Removes an id from the queue entirely (e.g. after unsubscribing). */
  forget(workshopId: string): void {
    this.drop(workshopId);
  }

  get(workshopId: string): DownloadItem | undefined {
    const item = this.items.find((i) => i.workshopId === workshopId);
    return item ? { ...item } : undefined;
  }

  snapshot(): DownloadQueueSnapshot {
    const items = this.items.map((i) => ({ ...i }));
    const open = items.filter((i) => i.state === 'queued' || i.state === 'downloading');
    const active = items.filter((i) => i.state === 'downloading');
    return {
      items,
      active: active.length,
      queued: items.filter((i) => i.state === 'queued').length,
      failed: items.filter((i) => i.state === 'failed').length,
      bytesRemaining: open.reduce((sum, i) => sum + Math.max(0, i.bytesTotal - i.bytesDone), 0),
      speed: active.reduce((sum, i) => sum + i.speed, 0),
    };
  }

  /** One step: start items, poll Steam, finish or fail. Never throws. */
  async tick(): Promise<void> {
    const client = this.getClient();
    if (!client) {
      for (const item of this.items.filter((i) => i.state === 'queued' || i.state === 'downloading')) {
        this.finish(item, 'failed', 'Steam is not running. Start Steam and retry.');
      }
      return;
    }
    this.preemptForPriority();
    await this.startNext(client);
    for (const item of this.items.filter((i) => i.state === 'downloading')) {
      try {
        this.poll(client, item);
      } catch (err) {
        this.log.warn(`[Downloads] poll ${item.workshopId} failed:`, (err as Error).message);
      }
    }
  }

  private newItem(workshopId: string, name: string | null, priority: boolean): DownloadItem {
    return {
      workshopId,
      name,
      kind: null,
      priority,
      state: 'queued',
      bytesDone: 0,
      bytesTotal: 0,
      speed: 0,
      etaSeconds: null,
      addedAt: this.now(),
      startedAt: null,
      finishedAt: null,
      message: null,
    };
  }

  private requeue(item: DownloadItem): void {
    Object.assign(item, this.newItem(item.workshopId, item.name, false));
    this.tracking.delete(item.workshopId);
    this.items = [...this.items.filter((i) => i !== item), item];
  }

  /** Where a new priority item goes: after the open priority items, before everything else. */
  private frontIndex(items = this.items): number {
    const index = items.findIndex((i) => !(i.priority && (i.state === 'queued' || i.state === 'downloading')));
    return index === -1 ? items.length : index;
  }

  private moveToFront(item: DownloadItem): void {
    const rest = this.items.filter((i) => i !== item);
    if (item.priority) {
      rest.splice(this.frontIndex(rest), 0, item);
    } else {
      // Ahead of the other waiting items, behind what is downloading.
      const firstQueued = rest.findIndex((i) => i.state === 'queued' && !i.priority);
      rest.splice(firstQueued === -1 ? rest.length : firstQueued, 0, item);
    }
    this.items = rest;
  }

  private drop(workshopId: string): void {
    this.items = this.items.filter((i) => i.workshopId !== workshopId);
    this.tracking.delete(workshopId);
  }

  /** A join is waiting: normal downloads step back so its mods are fetched first. */
  private preemptForPriority(): void {
    const waitingPriority = this.items.some((i) => i.state === 'queued' && i.priority);
    if (!waitingPriority) return;
    const activeNormal = this.items.filter((i) => i.state === 'downloading' && !i.priority);
    for (const item of activeNormal) {
      // Back to waiting; tracking is kept, so the baseline of an update survives the pause.
      item.state = 'queued';
      item.speed = 0;
      item.etaSeconds = null;
    }
  }

  private async startNext(client: UgcClient): Promise<void> {
    const anyPriorityOpen = this.items.some((i) => i.priority && (i.state === 'queued' || i.state === 'downloading'));
    let active = this.items.filter((i) => i.state === 'downloading').length;
    const waiting = this.items.filter((i) => i.state === 'queued' && (i.priority || !anyPriorityOpen));
    waiting.sort((a, b) => Number(b.priority) - Number(a.priority));
    for (const item of waiting) {
      if (active >= this.maxActive) break;
      await this.start(client, item);
      active++;
    }
  }

  private async start(client: UgcClient, item: DownloadItem): Promise<void> {
    const id = toBig(item.workshopId);
    const now = this.now();
    item.state = 'downloading';
    item.startedAt ??= now;
    let track = this.tracking.get(item.workshopId);
    if (!track) {
      const state = client.state(id);
      const install = client.installInfo(id);
      item.kind = state & UGC_STATE.INSTALLED ? 'update' : 'install';
      track = {
        baselineTimestamp: install?.timestamp ?? 0,
        firstRequestAt: now,
        lastRequestAt: now,
        requests: 0,
        sawActivity: false,
        lastProgressAt: now,
        activityEndedAt: null,
        lastBytes: 0,
        lastBytesAt: now,
      };
      this.tracking.set(item.workshopId, track);
      if (!(state & UGC_STATE.SUBSCRIBED)) {
        try {
          await client.subscribe(id);
        } catch (err) {
          this.finish(item, 'failed', `Steam refused the subscription: ${(err as Error).message}`);
          return;
        }
      }
    }
    this.request(client, item, track);
  }

  private request(client: UgcClient, item: DownloadItem, track: Tracking): void {
    track.lastRequestAt = this.now();
    track.requests++;
    try {
      client.download(toBig(item.workshopId), true);
    } catch {
      // download() is a priority hint; subscribing already queued the item
    }
  }

  private poll(client: UgcClient, item: DownloadItem): void {
    const track = this.tracking.get(item.workshopId);
    if (!track) return;
    const id = toBig(item.workshopId);
    const now = this.now();
    const state = client.state(id);
    const info = client.downloadInfo(id);
    const current = info ? Number(info.current) : 0;
    const total = info ? Number(info.total) : 0;
    const busy = (state & (UGC_STATE.DOWNLOADING | UGC_STATE.DOWNLOAD_PENDING)) !== 0;

    if (total > 0) {
      item.bytesTotal = total;
      item.bytesDone = current;
    }
    if (busy || (total > 0 && current < total)) {
      track.sawActivity = true;
      track.activityEndedAt = null;
    } else if (track.sawActivity && track.activityEndedAt === null) {
      track.activityEndedAt = now;
    }

    if (current !== track.lastBytes) {
      const dt = (now - track.lastBytesAt) / 1000;
      if (dt > 0 && current > track.lastBytes) {
        const instant = (current - track.lastBytes) / dt;
        item.speed = item.speed > 0 ? item.speed * 0.7 + instant * 0.3 : instant;
      }
      track.lastBytes = current;
      track.lastBytesAt = now;
      track.lastProgressAt = now;
    } else if (now - track.lastBytesAt > 5_000) {
      item.speed = 0;
    }
    item.etaSeconds = item.speed > 0 && item.bytesTotal > item.bytesDone ? Math.round((item.bytesTotal - item.bytesDone) / item.speed) : null;

    const installed = (state & UGC_STATE.INSTALLED) !== 0;
    const needsUpdate = (state & UGC_STATE.NEEDS_UPDATE) !== 0;
    const settled = installed && !needsUpdate && !busy;

    if (settled) {
      if (item.kind === 'install') return this.complete(item, null);
      const timestamp = client.installInfo(id)?.timestamp ?? 0;
      if (timestamp > track.baselineTimestamp) return this.complete(item, null);
      if (track.sawActivity && track.activityEndedAt !== null && now - track.activityEndedAt >= this.t.settleMs) {
        return this.complete(item, null);
      }
      if (!track.sawActivity) {
        if (track.requests < 2 && now - track.firstRequestAt >= this.t.quietRetriggerMs) {
          this.request(client, item, track);
          return;
        }
        if (track.requests >= 2 && now - track.lastRequestAt >= this.t.quietAfterRetriggerMs) {
          return this.complete(item, 'Steam had no new files for this mod (the author only edited its page).');
        }
      }
      return;
    }

    if (now - track.lastProgressAt >= this.t.failAfterNoProgressMs) {
      return this.finish(item, 'failed', 'Steam did not download this mod. Check the Steam downloads page, then retry.');
    }
    if (!busy && now - track.lastRequestAt >= this.t.reRequestEveryMs) this.request(client, item, track);
  }

  private complete(item: DownloadItem, message: string | null): void {
    if (item.bytesTotal > 0) item.bytesDone = item.bytesTotal;
    this.finish(item, 'done', message);
  }

  private finish(item: DownloadItem, state: 'done' | 'failed' | 'skipped', message: string | null): void {
    item.state = state;
    item.message = message;
    item.speed = 0;
    item.etaSeconds = null;
    item.finishedAt = this.now();
    item.priority = false;
    this.tracking.delete(item.workshopId);
    if (state === 'done') {
      try {
        this.options.onFinished?.({ ...item });
      } catch (err) {
        this.log.warn('[Downloads] onFinished failed:', (err as Error).message);
      }
    }
  }
}
