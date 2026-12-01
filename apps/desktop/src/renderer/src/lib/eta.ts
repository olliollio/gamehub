/** From this wait on, the time is highlighted: most players would rather pick another server. */
export const LONG_WAIT_SECONDS = 60 * 60;

/** Seconds a download of `bytes` takes at `bytesPerSecond`; null without a usable speed. */
export function downloadSeconds(bytes: number, bytesPerSecond: number | null | undefined): number | null {
  if (!bytesPerSecond || bytesPerSecond <= 0 || !Number.isFinite(bytesPerSecond)) return null;
  return Math.max(0, bytes) / bytesPerSecond;
}

/** Rough, human wait: "under 1 min", "about 12 min", "about 45 min", "about 2 h 10 min". */
export function formatWait(seconds: number): string {
  if (seconds < 60) return 'under 1 min';
  const minutes = seconds / 60;
  if (minutes < 15) return `about ${Math.ceil(minutes)} min`;
  if (minutes < 60) return `about ${Math.min(55, Math.round(minutes / 5) * 5)} min`;
  const rounded = Math.round(minutes / 10) * 10;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return `about ${h} h${m ? ` ${m} min` : ''}`;
}

/** Short form for list columns: "<1 min", "12 min", "2 h 10". */
export function formatWaitShort(seconds: number): string {
  return formatWait(seconds).replace('about ', '').replace('under 1 min', '<1 min').replace(/ h (\d+) min$/, ' h $1');
}
