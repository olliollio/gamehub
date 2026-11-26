import { readFileSync, writeFileSync } from 'node:fs';
import { isWorkshopId } from './constants.js';
import type { Logger } from './logger.js';
import { silentLogger } from './logger.js';
import type { FetchDetailsResult } from './workshop-api.js';
import { fetchPublishedFileDetails } from './workshop-api.js';
import type { InstalledMod } from './workshop-local.js';

/** Tolerance for clock skew between Steam's ACF stamps and the Workshop API. */
const SKEW_TOLERANCE_S = 60;
/** Mods updated this recently may not be on every server yet – worth a hint in the UI. */
const RECENT_WINDOW_S = 72 * 60 * 60;
const CACHE_TTL_MS = 30 * 60 * 1000;

export interface ModUpdateReport {
  outdated: string[];
  upToDate: string[];
  /** Up to date locally but updated on the Workshop within the last 72 h. */
  recentlyUpdated: string[];
  /** Installed mods we could not check (API failure). Treated as up to date. */
  unknown: string[];
  /** True when no Workshop data could be fetched at all. */
  apiError: boolean;
}

export interface ModUpdateCheckerOptions {
  /** JSON file that persists "updated by GameHub" stamps across restarts. */
  stampsPath?: string;
  fetchDetails?: (ids: string[]) => Promise<FetchDetailsResult>;
  now?: () => number;
  logger?: Logger;
}

interface CacheEntry {
  checkedAt: number;
  remoteUpdated: number | null;
}

/**
 * Compares installed mods against the Workshop. After GameHub re-downloads a mod,
 * Steam does not always refresh `timeupdated` in its ACF right away; the persisted
 * grace stamps prevent the same mod from being reported as outdated again.
 */
export class ModUpdateChecker {
  private readonly cache = new Map<string, CacheEntry>();
  private stamps: Record<string, number> = {};
  private readonly fetchDetails: (ids: string[]) => Promise<FetchDetailsResult>;
  private readonly now: () => number;
  private readonly log: Logger;

  constructor(private readonly options: ModUpdateCheckerOptions = {}) {
    this.log = options.logger ?? silentLogger;
    this.now = options.now ?? Date.now;
    this.fetchDetails = options.fetchDetails ?? ((ids) => fetchPublishedFileDetails(ids, { logger: this.log }));
    if (options.stampsPath) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(options.stampsPath, 'utf8'));
        if (parsed && typeof parsed === 'object') this.stamps = parsed as Record<string, number>;
      } catch {
        this.stamps = {};
      }
    }
  }

  async check(mods: InstalledMod[]): Promise<ModUpdateReport> {
    const report: ModUpdateReport = { outdated: [], upToDate: [], recentlyUpdated: [], unknown: [], apiError: false };
    const relevant = mods.filter((m) => isWorkshopId(m.workshopId));
    if (relevant.length === 0) return report;

    const now = this.now();
    const stale = relevant.filter((m) => {
      const entry = this.cache.get(m.workshopId);
      return !entry || now - entry.checkedAt >= CACHE_TTL_MS;
    });

    if (stale.length > 0) {
      const { details, failed } = await this.fetchDetails(stale.map((m) => m.workshopId));
      report.apiError = details.size === 0 && failed.length > 0;
      const failedSet = new Set(failed);
      for (const mod of stale) {
        if (failedSet.has(mod.workshopId)) continue;
        this.cache.set(mod.workshopId, { checkedAt: now, remoteUpdated: details.get(mod.workshopId)?.timeUpdated ?? null });
      }
    }

    const nowS = now / 1000;
    for (const mod of relevant) {
      const entry = this.cache.get(mod.workshopId);
      if (!entry || entry.remoteUpdated === null) {
        (entry ? report.upToDate : report.unknown).push(mod.workshopId);
        continue;
      }
      const local = Math.max(mod.timeUpdated, this.stamps[mod.workshopId] ?? 0);
      if (local > 0 && entry.remoteUpdated > local + SKEW_TOLERANCE_S) {
        report.outdated.push(mod.workshopId);
      } else {
        report.upToDate.push(mod.workshopId);
        if (nowS - entry.remoteUpdated < RECENT_WINDOW_S) report.recentlyUpdated.push(mod.workshopId);
      }
    }
    return report;
  }

  /** Call after GameHub has successfully (re-)downloaded these mods. */
  markUpdated(workshopIds: string[]): void {
    const nowS = Math.floor(this.now() / 1000);
    for (const id of workshopIds) {
      const remote = this.cache.get(id)?.remoteUpdated;
      this.stamps[id] = remote ?? nowS;
    }
    if (this.options.stampsPath) {
      try {
        writeFileSync(this.options.stampsPath, JSON.stringify(this.stamps));
      } catch (err) {
        this.log.warn('[ModUpdate] could not persist stamps:', (err as Error).message);
      }
    }
  }
}
