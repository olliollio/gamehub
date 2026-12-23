import type { PlayerHistory, PlayerHistoryPoint } from '../../../shared/ipc';

/** Time ranges of the player chart. */
export const PLAYER_RANGES = ['24h', '7d', '30d'] as const;
export type PlayerRange = (typeof PLAYER_RANGES)[number];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** LauncherDB checks every 30 minutes to 2 hours; longer without a check than this is a gap in the line. */
const GAP = 5 * HOUR;

/** The checks of one range, ready to draw. */
export interface CheckSeries {
  from: number;
  to: number;
  points: PlayerHistoryPoint[];
  /** Runs of answered checks; the line breaks between them (server offline, checks missing). */
  runs: PlayerHistoryPoint[][];
  /** Nothing was recorded from `from` until here; null when the range is covered. */
  missingUntil: number | null;
}

/** The range ends at the last check, so the newest number always sits at the right edge. */
export function checkSeries(points: PlayerHistoryPoint[], range: '24h' | '7d'): CheckSeries | null {
  const last = points.at(-1);
  if (!last) return null;
  const to = last.t;
  const from = to - (range === '24h' ? DAY : 7 * DAY);
  const shown = points.filter((p) => p.t >= from);
  const runs: PlayerHistoryPoint[][] = [];
  let before: PlayerHistoryPoint | null = null;
  for (const p of shown) {
    if (p.online) {
      if (before?.online && p.t - before.t <= GAP) runs.at(-1)!.push(p);
      else runs.push([p]);
    }
    before = p;
  }
  const first = shown[0]!.t;
  return { from, to, points: shown, runs, missingUntil: first - from > GAP ? first : null };
}

/** A day of the 30-day chart; without numbers when nothing was recorded. */
export interface DaySlot {
  /** `2026-12-17` (UTC) */
  date: string;
  avg: number | null;
  peak: number | null;
}

export interface DaySeries {
  days: DaySlot[];
  /** How many days at the start lie before the first recorded one. */
  missing: number;
}

/** The last 30 days up to the newest recorded one. */
export function daySeries(daily: PlayerHistory['daily'], count = 30): DaySeries | null {
  const last = daily.at(-1);
  if (!last) return null;
  const byDate = new Map(daily.map((d) => [d.date, d]));
  const end = Date.parse(`${last.date}T00:00:00Z`);
  const days = Array.from({ length: count }, (_, i): DaySlot => {
    const date = new Date(end - (count - 1 - i) * DAY).toISOString().slice(0, 10);
    const d = byDate.get(date);
    return { date, avg: d?.avg ?? null, peak: d?.peak ?? null };
  });
  return { days, missing: days.findIndex((d) => d.peak !== null) };
}

export interface PlayerSummary {
  peakDay: number | null;
  averageWeek: number | null;
  peakWeek: number | null;
}

/** The numbers under the chart; checks the server did not answer do not count. */
export function playerSummary(h: PlayerHistory): PlayerSummary {
  const answered = (range: '24h' | '7d') => (checkSeries(h.points, range)?.points ?? []).filter((p) => p.online).map((p) => p.players);
  const day = answered('24h');
  const week = answered('7d');
  const peakDay = h.peak24h ?? (day.length ? Math.max(...day) : null);
  return {
    peakDay,
    averageWeek: week.length ? Math.round(week.reduce((a, b) => a + b, 0) / week.length) : null,
    peakWeek: week.length ? Math.max(...week, peakDay ?? 0) : null,
  };
}

/** Top of the scale: the next round number at or above the highest value. */
export function scaleTop(max: number): number {
  if (max <= 5) return 5;
  const raw = max / 4;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((f) => f * unit).find((s) => s >= raw)!);
  return Math.ceil(max / step) * step;
}
