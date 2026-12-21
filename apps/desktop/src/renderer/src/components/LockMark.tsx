import { t } from '../lib/i18n';
import { isWhitelistByName } from '../lib/access';

/**
 * Orange lock behind a server name in the lists of every game: the server needs a password, or
 * only players on its whitelist get in. `whitelist` is what the game reports (true / false), or
 * null / undefined when it reports nothing; then the server name decides.
 */
export function LockMark({ name, password, whitelist }: { name: string; password?: boolean | null; whitelist?: boolean | null }) {
  const byName = whitelist == null && isWhitelistByName(name);
  const reasons = [
    password && t('Needs a password'),
    whitelist === true && t('Whitelist: only players with an account on the server'),
    byName && t('Whitelist (going by the server name)'),
  ].filter((r): r is string => Boolean(r));
  if (!reasons.length) return null;
  const label = reasons.join(' · ');
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" className="shrink-0 text-warn" aria-label={label} role="img">
      <title>{label}</title>
      <path fill="currentColor" d="M5 7V5a3 3 0 1 1 6 0v2h.5A1.5 1.5 0 0 1 13 8.5v5A1.5 1.5 0 0 1 11.5 15h-7A1.5 1.5 0 0 1 3 13.5v-5A1.5 1.5 0 0 1 4.5 7H5Zm1.5 0h3V5a1.5 1.5 0 0 0-3 0v2Z" />
    </svg>
  );
}
