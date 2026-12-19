import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Download and usage counts per day, for the owner (`/v1/stats?key=…`). Only numbers are kept:
 * "unique" counts tell people apart by a hash of their IP with a random key that lives in memory
 * only and changes every day, so no IP address, and nothing that leads back to one, is stored.
 */
export interface UsageDay {
  /** Clicks on the website's download button (`/download/windows`). */
  downloads: number;
  /** Different networks that clicked download that day. */
  downloaders: number;
  /** Installers fetched (download clicks and app updates). */
  installers: number;
  /** Different networks whose installed app checked for updates that day (≈ people using GameHub). */
  activeApps: number;
}

export type UsageEvent = 'download' | 'installer' | 'updateCheck';

const DAYS_KEPT = 400;
const emptyDay = (): UsageDay => ({ downloads: 0, downloaders: 0, installers: 0, activeApps: 0 });

export class UsageStats {
  private days: Record<string, UsageDay> = {};
  private today = '';
  private salt = randomBytes(16);
  private seen: Record<'download' | 'updateCheck', Set<string>> = { download: new Set(), updateCheck: new Set() };
  private dirty = false;

  constructor(
    private readonly file: string | null,
    private readonly now: () => number = Date.now,
  ) {}

  load(): void {
    if (!this.file || !existsSync(this.file)) return;
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as { days?: Record<string, UsageDay> };
      if (data.days && typeof data.days === 'object') this.days = data.days;
    } catch {
      // A damaged file only costs the old counts.
    }
  }

  save(): void {
    if (!this.file || !this.dirty) return;
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ days: this.days }));
    renameSync(tmp, this.file);
    this.dirty = false;
  }

  record(event: UsageEvent, ip: string): void {
    const day = this.day();
    this.dirty = true;
    if (event === 'installer') {
      day.installers++;
      return;
    }
    if (event === 'download') day.downloads++;
    const id = createHash('sha256').update(this.salt).update(ip).digest('base64url').slice(0, 16);
    const seen = this.seen[event];
    if (seen.has(id)) return;
    seen.add(id);
    if (event === 'download') day.downloaders++;
    else day.activeApps++;
  }

  summary(): { total: { downloads: number; installers: number }; days: Array<{ date: string } & UsageDay> } {
    this.day();
    const dates = Object.keys(this.days).sort().reverse();
    const total = { downloads: 0, installers: 0 };
    for (const d of dates) {
      total.downloads += this.days[d]!.downloads;
      total.installers += this.days[d]!.installers;
    }
    return { total, days: dates.map((date) => ({ date, ...this.days[date]! })) };
  }

  /** Today's counts (UTC); a new day starts with a new key and forgets who was seen. */
  private day(): UsageDay {
    const date = new Date(this.now()).toISOString().slice(0, 10);
    if (date !== this.today) {
      this.today = date;
      this.salt = randomBytes(16);
      this.seen = { download: new Set(), updateCheck: new Set() };
      const dates = Object.keys(this.days).sort();
      for (const old of dates.slice(0, Math.max(0, dates.length - DAYS_KEPT))) delete this.days[old];
    }
    return (this.days[date] ??= emptyDay());
  }
}

/** Constant-time check of the `key` query parameter against STATS_KEY. */
export function isStatsKey(given: string | null, expected: string | null): boolean {
  if (!given || !expected) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

const esc = (n: number): string => n.toLocaleString('en-US');

/** The counts as a small page, readable in any browser. */
export function usagePage(summary: ReturnType<UsageStats['summary']>): string {
  const rows = summary.days
    .map((d) => `<tr><td>${d.date}</td><td>${esc(d.downloads)}</td><td>${esc(d.downloaders)}</td><td>${esc(d.activeApps)}</td><td>${esc(d.installers)}</td></tr>`)
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>GameHub stats</title>
<style>body{font:15px system-ui,sans-serif;background:#111;color:#e8e6df;margin:32px}h1{font-size:20px}table{border-collapse:collapse}td,th{padding:6px 14px;text-align:right;border-bottom:1px solid #333}td:first-child,th:first-child{text-align:left}th{font-weight:600;color:#b5c45c}p{color:#999;max-width:60ch}</style></head><body>
<h1>GameHub: ${esc(summary.total.downloads)} downloads in total</h1>
<table><tr><th>Day (UTC)</th><th>Downloads</th><th>Different people</th><th>Apps in use</th><th>Installers sent</th></tr>${rows}</table>
<p>Downloads: clicks on the website's download button. Different people: counted once per network and day. Apps in use: installed apps that checked for updates that day. Installers sent: downloads plus app updates.</p>
</body></html>`;
}
