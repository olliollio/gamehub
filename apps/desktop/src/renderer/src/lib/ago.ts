import { t } from './i18n';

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
