import { formatBytes } from './api';
import { t } from './i18n';

export function formatSpeed(bytesPerSecond: number): string {
  return bytesPerSecond > 0 ? `${formatBytes(bytesPerSecond)}/s` : '–';
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '–';
  if (seconds < 60) return t('{s} s', { s: Math.max(1, Math.round(seconds)) });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t('{m} min', { m: minutes });
  const hours = Math.floor(minutes / 60);
  return t('{h} h {m} min', { h: hours, m: minutes % 60 });
}

const DAY = 24 * 60 * 60 * 1000;

/** "Today", "Yesterday", "5 days ago", "3 wk ago" … for a unix-ms timestamp. */
export function formatAgo(ms: number | null, now = Date.now()): string {
  if (!ms) return t('Never');
  const days = Math.floor((now - ms) / DAY);
  if (days <= 0) return t('Today');
  if (days === 1) return t('Yesterday');
  if (days < 14) return t('{n} days ago', { n: days });
  if (days < 60) return t('{n} wk ago', { n: Math.round(days / 7) });
  if (days < 365) return t('{n} mo ago', { n: Math.round(days / 30) });
  return t('{n} yr ago', { n: Math.round(days / 365) });
}

export const OPEN_DOWNLOADS_EVENT = 'gamehub:open-downloads';

/** Opens the download manager from anywhere in the UI. */
export function openDownloads(): void {
  window.dispatchEvent(new Event(OPEN_DOWNLOADS_EVENT));
}

export function percent(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
}

/**
 * Download sizes the interface already knows (server list, server details). Steam reports a mod's
 * size only once its download starts; until then these keep overall progress bars honest.
 */
const knownSizes = new Map<string, number>();

export function rememberModSizes(entries: Iterable<[string, number | null | undefined]>): void {
  for (const [id, size] of entries) if (size && size > 0) knownSizes.set(id, size);
}

/** Size of a mod: what Steam reports, else what the interface learned earlier, else 0. */
export function modSize(workshopId: string, reported = 0): number {
  return reported > 0 ? reported : (knownSizes.get(workshopId) ?? 0);
}

/** Settings → "Check all mod files": the Mods page runs the check for every installed mod once it opens. */
let checkAllPending = false;

export function requestCheckAllMods(): void {
  checkAllPending = true;
}

export function takeCheckAllRequest(): boolean {
  const pending = checkAllPending;
  checkAllPending = false;
  return pending;
}

