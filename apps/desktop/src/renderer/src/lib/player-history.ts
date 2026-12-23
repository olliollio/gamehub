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
  /** Last and next answered check around every break, for the dashed line over it. */
  bridges: [PlayerHistoryPoint, PlayerHistoryPoint][];
  /** Stretches without any check on record (LauncherDB did not see the server at all). */
  unseen: { from: number; to: number }[];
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
  const unseen: CheckSeries['unseen'] = [];
  shown.forEach((p, i) => {
    const before = shown[i - 1];
    const apart = before !== undefined && p.t - before.t > GAP;
    if (apart) unseen.push({ from: before.t, to: p.t });
    if (!p.online) return;
    if (before?.online && !apart) runs.at(-1)!.push(p);
    else runs.push([p]);
  });
  const bridges = runs.slice(1).map((run, i): [PlayerHistoryPoint, PlayerHistoryPoint] => [runs[i]!.at(-1)!, run[0]!]);
  const first = shown[0]!.t;
  return { from, to, points: shown, runs, bridges, unseen, missingUntil: first - from > GAP ? first : null };
}

export interface TimeAxis {
  /** Where the plot gets a fine upright line: every 6 hours, or midnight. */
  lines: number[];
  /** Where a time or a day is written: at the lines, or in the middle of each day. */
  labels: number[];
}

/** Round times for the axis, in the player's time zone: 0, 6, 12 and 18 o'clock, or whole days. */
export function timeAxis(from: number, to: number, range: '24h' | '7d'): TimeAxis {
  const hours = range === '24h' ? 6 : 24;
  const d = new Date(from);
  d.setHours(Math.floor(d.getHours() / hours) * hours, 0, 0, 0);
  // Stepped by the clock, not by milliseconds: stays round when the clocks change.
  const steps: number[] = [];
  while (d.getTime() < to) {
    steps.push(d.getTime());
    d.setHours(d.getHours() + hours);
  }
  steps.push(d.getTime());
  const lines = steps.filter((s) => s > from && s < to);
  if (range === '24h') return { lines, labels: lines };
  // A day cut off at the edge is named only when at least half of it shows.
  const labels = steps.slice(1).flatMap((end, i) => {
    const [a, b] = [Math.max(from, steps[i]!), Math.min(to, end)];
    return b - a >= DAY / 2 ? [(a + b) / 2] : [];
  });
  return { lines, labels };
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
