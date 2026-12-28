import type { GameId, SavedServer, Settings } from '../../../shared/ipc';
import { locale, t } from './i18n';
import { formatAgo } from './ago';

const DAY = 24 * 60 * 60 * 1000;

function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "18.12.2026" in the interface language. */
export function playedDate(ms: number): string {
  return new Date(ms).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** "Today, 14:32", "Yesterday, 21:05", "4 days ago": by calendar day, so it always fits the date next to it. */
export function playedAgo(ms: number, now = Date.now()): string {
  const today = startOfDay(now);
  // Half a day more: days of 23 or 25 hours (clock change) still count as one.
  const ago = formatAgo(startOfDay(ms), today + DAY / 2);
  const yesterday = startOfDay(today - DAY / 2);
  return ms < yesterday ? ago : `${ago}, ${new Date(ms).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`;
}

/** Tooltip: "Last played: 18 December 2026 at 14:32". */
export function playedTitle(ms: number): string {
  return t('Last played: {time}', { time: new Date(ms).toLocaleString(locale(), { dateStyle: 'long', timeStyle: 'short' }) });
}

const RECENT = { dayz: 'recent', rust: 'rustRecent', '7dtd': 'sevenDaysRecent', scum: 'scumRecent', pz: 'pzRecent', asa: 'asaRecent' } as const satisfies Record<GameId, keyof Settings>;

/** The server the player joined last in this game; null when there is none yet. */
export function lastServer(settings: Settings, game: GameId): SavedServer | null {
  return byLastPlayed(settings[RECENT[game]], -1)[0] ?? null;
}

/** Saved servers by their last join, latest first (`dir` -1) or oldest first; those without a time stay last. */
export function byLastPlayed(servers: SavedServer[], dir: 1 | -1): SavedServer[] {
  return [...servers].sort((a, b) => {
    if (!a.lastJoined || !b.lastJoined) return (a.lastJoined ? 0 : 1) - (b.lastJoined ? 0 : 1);
    return (a.lastJoined - b.lastJoined) * dir;
  });
}
