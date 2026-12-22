import { playedAgo, playedDate, playedTitle } from '../lib/last-played';

/**
 * "Last played" in the Played tab of every server list (Olli, 2026-12-22): a column behind the
 * name in a wide list; in a narrower one the time moves to the row's second line. The column's
 * width sits in the grid templates as `var(--played-col,)`, which only this tab sets.
 */
export const PLAYED_COLUMN = '@5xl:[--played-col:152px]';
/** Visible with / without the column. */
export const PLAYED_WIDE = 'hidden @5xl:block';
export const PLAYED_NARROW = '@5xl:hidden';

export function LastPlayedCell({ ms, dim }: { ms: number | null; /** Greyed out, as the rest of an unlisted server's row. */ dim?: boolean }) {
  if (!ms) return <span className={`text-muted/50 ${PLAYED_WIDE}`}>–</span>;
  return (
    <span className={`min-w-0 ${PLAYED_WIDE} ${dim ? 'opacity-50' : ''}`} title={playedTitle(ms)}>
      <span className="block truncate font-mono text-[13px] tabular-nums">{playedDate(ms)}</span>
      <span className="mt-0.5 block truncate text-xs text-muted">{playedAgo(ms)}</span>
    </span>
  );
}

/** " · Yesterday, 21:05" in the second line of a row, where the column has no room. */
export function LastPlayedLine({ ms }: { ms: number | null | undefined }) {
  if (!ms) return null;
  return (
    <span className={`text-ink ${PLAYED_NARROW}`} title={playedTitle(ms)}>
      {' · '}
      {playedAgo(ms)}
    </span>
  );
}
