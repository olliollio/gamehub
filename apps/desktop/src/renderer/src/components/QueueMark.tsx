import { Users } from 'lucide-react';
import { t } from '../lib/i18n';

/**
 * Players waiting to get on a full server, under the player count in the lists: "+72" and the
 * "users" icon (Feather's, which Lucide carries on) instead of the word "queue" (Olli, 2026-12-21).
 * The tooltip says it in words.
 */
export function QueueMark({ count }: { count: number | null | undefined }) {
  if (!count) return null;
  const label = t('{n} in queue', { n: count });
  return (
    <span className="mt-0.5 flex items-center justify-end gap-1 text-xs text-warn" title={label}>
      +{count}
      <Users className="size-3.5 shrink-0" strokeWidth={2} aria-label={label} role="img" />
    </span>
  );
}
