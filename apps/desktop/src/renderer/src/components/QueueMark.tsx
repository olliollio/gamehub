import { t } from '../lib/i18n';

/**
 * Players waiting to get on a full server, under the player count in the lists: "+72" and a queue
 * icon (three people in a row, getting smaller) instead of the word "queue" (Olli, 2026-12-21).
 * The tooltip says it in words.
 */
export function QueueMark({ count }: { count: number | null | undefined }) {
  if (!count) return null;
  const label = t('{n} in queue', { n: count });
  return (
    <span className="mt-0.5 flex items-center justify-end gap-1 text-xs text-warn" title={label}>
      +{count}
      <svg viewBox="0 0 28 20" width="18" height="13" className="shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-label={label} role="img">
        <circle cx="6.5" cy="5.6" r="3.4" />
        <path d="M1.5 19a5 5 0 0 1 10 0" />
        <circle cx="16" cy="8.4" r="2.7" />
        <path d="M12.2 19a3.8 3.8 0 0 1 7.6 0" />
        <circle cx="24" cy="11.1" r="2.1" />
        <path d="M21.2 19a2.8 2.8 0 0 1 5.6 0" />
      </svg>
    </span>
  );
}
