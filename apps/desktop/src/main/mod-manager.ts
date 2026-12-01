import { shell } from 'electron';
import type log from 'electron-log';
import path from 'node:path';
import {
  DownloadQueue,
  ModUsageStore,
  UGC_STATE,
  checkModFolder,
  describeModHealth,
  fetchPublishedFileDetails,
  isWorkshopId,
  type InstalledModScan,
  type ModUpdateChecker,
} from '@gamehub/dayz-core';
import type {
  DownloadEstimate,
  DownloadProgress,
  DownloadQueueAction,
  DownloadQueueView,
  ModCheckResult,
  ModOverview,
  ModOverviewEntry,
  Result,
  Settings,
} from '../shared/ipc';
import type { SteamWorkshop } from './steam-workshop';
import { serverKey } from './settings';
import { DownloadSpeedMemory } from './download-speed';
import { runSpeedTest } from './speed-test';

const TICK_MS = 1000;
const MAX_USED_ON = 10;

export interface ModManagerDeps {
  workshop: SteamWorkshop;
  updates: ModUpdateChecker;
  logger: typeof log;
  userDataDir: string;
  scan: (force?: boolean) => InstalledModScan;
  invalidateScan: () => void;
  libraries: () => string[];
  settings: () => Settings;
}

/**
 * DayZ mod management behind the Mods page and the download manager: the download queue,
 * usage statistics, unsubscribing and file checks. DayZ-specific by design, so it can move
 * into the DayZ game adapter as one piece.
 */
export class ModManager {
  private readonly queue: DownloadQueue;
  private readonly usage: ModUsageStore;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  /** Workshop titles of mods that are not on disk (subscribed but missing, queued). */
  private readonly titles = new Map<string, string | null>();
  /** Unsubscribed through GameHub in this run; Steam deletes them when GameHub quits. */
  private readonly unsubscribed = new Set<string>();
  /** How fast Steam downloaded mods here before, for time estimates. */
  private readonly speed: DownloadSpeedMemory;

  constructor(private readonly deps: ModManagerDeps) {
    this.speed = new DownloadSpeedMemory(path.join(deps.userDataDir, 'download-speed.json'), Date.now, deps.logger);
    this.usage = new ModUsageStore(path.join(deps.userDataDir, 'mod-usage.json'), Date.now, deps.logger);
    this.queue = new DownloadQueue({
      getClient: () => deps.workshop.ugc(),
      logger: deps.logger,
      onFinished: (item) => {
        deps.updates.markUpdated([item.workshopId]);
        deps.invalidateScan();
        deps.logger.info(`[Downloads] ${item.workshopId} ${item.kind ?? ''} done${item.message ? ` (${item.message})` : ''}`);
      },
    });
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // ---- downloads ----

  /**
   * Queues mods. Without Steam the Workshop pages open in the Steam app instead, so the
   * player can subscribe by hand.
   */
  async download(workshopIds: string[], priority: boolean): Promise<Result<{ viaSteamApp: boolean }>> {
    const ids = [...new Set(workshopIds.filter(isWorkshopId))];
    if (ids.length === 0) return { ok: false, error: 'No valid Workshop ids.' };
    if (!this.deps.workshop.ugc()) {
      for (const id of ids) await shell.openExternal(`steam://url/CommunityFilePage/${id}`);
      return { ok: true, value: { viaSteamApp: true } };
    }
    for (const id of ids) this.unsubscribed.delete(id);
    const names = this.nameLookup();
    this.queue.enqueue(
      ids.map((workshopId) => ({ workshopId, name: names(workshopId) })),
      { priority },
    );
    void this.fillTitles(ids.filter((id) => !names(id)));
    this.ensureTicking();
    void this.tick();
    return { ok: true, value: { viaSteamApp: false } };
  }

  view(): DownloadQueueView {
    const snap = this.queue.snapshot();
    return {
      ...snap,
      items: snap.items.map((i) => ({ ...i, name: i.name ?? this.titles.get(i.workshopId) ?? null })),
      steamReady: this.deps.workshop.ready,
    };
  }

  control(action: DownloadQueueAction, workshopId?: string): DownloadQueueView {
    this.queue.act(action, workshopId);
    if (this.queue.busy) this.ensureTicking();
    return this.view();
  }

  /** Cancels a join's downloads: waiting ones are dropped, running ones skipped. */
  cancel(workshopIds: string[]): DownloadQueueView {
    for (const id of workshopIds) {
      const item = this.queue.get(id);
      if (item?.state === 'queued') this.queue.act('remove', id);
      else if (item?.state === 'downloading') this.queue.act('skip', id);
    }
    return this.view();
  }

  /** Progress in the shape the server panel's join flow polls. */
  progress(workshopIds: string[]): DownloadProgress[] {
    const fallback = this.deps.workshop.progress(
      workshopIds.filter((id) => !this.queue.get(id)),
      this.deps.libraries(),
    );
    return workshopIds.map((workshopId) => {
      const item = this.queue.get(workshopId);
      if (!item) return fallback.find((p) => p.workshopId === workshopId) ?? { workshopId, state: 'unknown', bytesDone: 0, bytesTotal: 0 };
      const state: DownloadProgress['state'] =
        item.state === 'done' ? 'installed' : item.state === 'downloading' ? (item.bytesDone > 0 ? 'downloading' : 'queued') : item.state === 'queued' ? 'queued' : 'unknown';
      return { workshopId, state, bytesDone: item.bytesDone, bytesTotal: item.bytesTotal };
    });
  }

  /** Download speed for "about 12 min" hints: measured earlier, and right now. */
  estimate(): DownloadEstimate {
    return { averageBytesPerSecond: this.speed.bytesPerSecond, source: this.speed.source, liveBytesPerSecond: this.queue.snapshot().speed };
  }

  /**
   * Before the first real mod download: a few seconds of test download so the time hints
   * work right away. Skipped once Steam downloads were measured, and while mods download.
   */
  async speedTestIfNeeded(): Promise<void> {
    if (!this.speed.needsSpeedTest() || this.queue.busy) return;
    const bytesPerSecond = await runSpeedTest().catch(() => null);
    if (bytesPerSecond === null) {
      this.deps.logger.warn('[SpeedTest] no result');
      return;
    }
    this.speed.recordSpeedTest(bytesPerSecond);
    this.deps.logger.info(`[SpeedTest] ${(bytesPerSecond / 1024 / 1024).toFixed(1)} MB/s`);
  }

  private ensureTicking(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.queue.tick();
      this.speed.observe(
        this.queue
          .snapshot()
          .items.filter((i) => i.state === 'downloading')
          .map((i) => ({ workshopId: i.workshopId, bytesDone: i.bytesDone })),
      );
    } catch (err) {
      this.deps.logger.warn('[Downloads] tick failed:', (err as Error).message);
    } finally {
      this.ticking = false;
      if (!this.queue.busy && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
        this.speed.observe([]);
      }
    }
  }

  // ---- usage ----

  recordJoin(host: string, port: number, name: string | null, modIds: string[]): void {
    this.usage.recordJoin(serverKey({ host, port }), name, modIds);
  }

  rememberServerMods(host: string, port: number, name: string | null, modIds: string[]): void {
    this.usage.rememberServerMods(serverKey({ host, port }), name, modIds);
  }

  // ---- overview ----

  async overview(): Promise<ModOverview> {
    const scan = this.deps.scan(true);
    const report = await this.deps.updates.check(scan.mods);
    const outdated = new Set(report.outdated);
    const unknown = new Set(report.unknown);
    const steamReady = this.deps.workshop.ugc() !== null;
    const subscribed = steamReady ? this.deps.workshop.subscribedItems() : null;
    const subscribedSet = subscribed ? new Set(subscribed) : null;
    const installedIds = new Set(scan.mods.map((m) => m.workshopId));

    const settings = this.deps.settings();
    const favorites = settings.favorites.map((f) => ({ key: serverKey(f), name: f.name ?? serverKey(f) }));
    const favoriteMods = favorites.map((f) => ({ name: f.name, mods: new Set(this.usage.server(f.key)?.mods ?? []) }));

    const missing = (subscribed ?? []).filter((id) => !installedIds.has(id));
    await this.fillTitles(missing.filter((id) => !this.titles.has(id)));

    const entry = (workshopId: string, base: Pick<ModOverviewEntry, 'name' | 'size' | 'timeUpdated' | 'installed'>): ModOverviewEntry => {
      const u = this.usage.usage(workshopId);
      const q = this.queue.get(workshopId);
      const isSubscribed = subscribedSet ? subscribedSet.has(workshopId) : null;
      const update: ModOverviewEntry['update'] = !base.installed ? 'unknown' : outdated.has(workshopId) ? 'outdated' : unknown.has(workshopId) ? 'unknown' : 'up-to-date';
      const removalPending = base.installed && this.unsubscribed.has(workshopId) && isSubscribed !== true;
      const downloadOpen = q?.state === 'queued' || q?.state === 'downloading';
      let attention: ModOverviewEntry['attention'] = null;
      if (!removalPending && !downloadOpen) {
        if (q?.state === 'failed') attention = 'failed';
        else if (!base.installed) attention = 'missing';
        else if (update === 'outdated' && q?.state !== 'done') attention = 'outdated';
      }
      return {
        workshopId,
        ...base,
        subscribed: isSubscribed,
        update: q?.state === 'done' && update === 'outdated' ? 'up-to-date' : update,
        download: q?.state ?? null,
        downloadMessage: q?.message ?? null,
        lastUsed: u?.lastUsed ?? null,
        joins: u?.joins ?? 0,
        usedOn: this.usage
          .serversUsing(workshopId)
          .slice(0, MAX_USED_ON)
          .map((key) => this.usage.server(key)?.name ?? key),
        requiredByFavorites: favoriteMods.filter((f) => f.mods.has(workshopId)).map((f) => f.name),
        attention,
        removalPending,
      };
    };

    const mods: ModOverviewEntry[] = [
      ...scan.mods.map((m) => entry(m.workshopId, { name: m.name, size: m.size, timeUpdated: m.timeUpdated, installed: true })),
      ...missing.map((id) => entry(id, { name: this.titles.get(id) ?? null, size: 0, timeUpdated: 0, installed: false })),
    ].sort((a, b) => (a.name ?? a.workshopId).localeCompare(b.name ?? b.workshopId));

    return {
      mods,
      totalSize: scan.mods.reduce((sum, m) => sum + m.size, 0),
      updateCheckFailed: report.apiError,
      steamReady,
      usageSince: this.usage.since,
    };
  }

  // ---- unsubscribe, check, folders ----

  async unsubscribe(workshopIds: string[]): Promise<Result<{ unsubscribed: number }>> {
    const ids = [...new Set(workshopIds.filter(isWorkshopId))];
    if (ids.length === 0) return { ok: false, error: 'No valid Workshop ids.' };
    if (!this.deps.workshop.init()) return { ok: false, error: 'Steam is not running. Start Steam to manage subscriptions.' };
    const done = await this.deps.workshop.unsubscribe(ids);
    for (const id of done) {
      this.queue.forget(id);
      this.unsubscribed.add(id);
    }
    this.deps.invalidateScan();
    if (done.length === 0) return { ok: false, error: 'Steam did not accept the request. Try again in a moment.' };
    return { ok: true, value: { unsubscribed: done.length } };
  }

  check(workshopIds: string[]): ModCheckResult[] {
    const scan = this.deps.scan();
    const byId = new Map(scan.mods.map((m) => [m.workshopId, m]));
    return workshopIds.filter(isWorkshopId).map((workshopId) => {
      const mod = byId.get(workshopId);
      const health = checkModFolder(mod?.dir ?? null);
      const problems = health.issues.map(describeModHealth);
      const state = this.deps.workshop.itemState(workshopId);
      if (state !== null && state & UGC_STATE.NEEDS_UPDATE) problems.push('Steam reports that this mod needs an update.');
      return { workshopId, ok: problems.length === 0, problems };
    });
  }

  async openFolder(workshopId: string): Promise<void> {
    if (!isWorkshopId(workshopId)) return;
    const mod = this.deps.scan().mods.find((m) => m.workshopId === workshopId);
    if (mod) await shell.openPath(mod.dir);
  }

  // ---- helpers ----

  private nameLookup(): (id: string) => string | null {
    const names = new Map(this.deps.scan().mods.map((m) => [m.workshopId, m.name]));
    return (id) => names.get(id) ?? this.titles.get(id) ?? null;
  }

  private async fillTitles(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const { details } = await fetchPublishedFileDetails(ids, { logger: this.deps.logger });
    for (const id of ids) {
      const d = details.get(id);
      if (d) this.titles.set(id, d.title);
    }
  }
}
