import { t } from './i18n';
/** From this wait on, the time is highlighted: most players would rather pick another server. */
export const LONG_WAIT_SECONDS = 60 * 60;

/** Seconds a download of `bytes` takes at `bytesPerSecond`; null without a usable speed. */
export function downloadSeconds(bytes: number, bytesPerSecond: number | null | undefined): number | null {
  if (!bytesPerSecond || bytesPerSecond <= 0 || !Number.isFinite(bytesPerSecond)) return null;
  return Math.max(0, bytes) / bytesPerSecond;
}

/** Rough, human wait: "under 1 min", "about 12 min", "about 45 min", "about 2 h 10 min". */
export function formatWait(seconds: number): string {
  const r = rounded(seconds);
  if (r === null) return t('under 1 min');
  if (r.h === 0) return t('about {m} min', { m: r.m });
  return r.m ? t('about {h} h {m} min', { h: r.h, m: r.m }) : t('about {h} h', { h: r.h });
}

/** Short form for list columns: "<1 min", "12 min", "2 h 10". */
export function formatWaitShort(seconds: number): string {
  const r = rounded(seconds);
  if (r === null) return t('<1 min');
  if (r.h === 0) return t('{m} min', { m: r.m });
  return r.m ? t('{h} h {m}', { h: r.h, m: r.m }) : t('{h} h', { h: r.h });
}

/** Hours and minutes, rounded like a person would; null under a minute. */
function rounded(seconds: number): { h: number; m: number } | null {
  if (seconds < 60) return null;
  const minutes = seconds / 60;
  if (minutes < 15) return { h: 0, m: Math.ceil(minutes) };
  if (minutes < 60) return { h: 0, m: Math.min(55, Math.round(minutes / 5) * 5) };
  const total = Math.round(minutes / 10) * 10;
  return { h: Math.floor(total / 60), m: total % 60 };
}
