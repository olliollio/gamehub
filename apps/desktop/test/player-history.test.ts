import { describe, expect, it } from 'vitest';
import type { PlayerHistoryPoint } from '../src/shared/ipc';
import { checkSeries, daySeries, playerSummary, scaleTop, timeAxis } from '../src/renderer/src/lib/player-history';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 22, 12);
/** A check `hoursAgo`; null players = the server did not answer. */
const check = (hoursAgo: number, players: number | null): PlayerHistoryPoint => ({ t: NOW - hoursAgo * HOUR, players: players ?? 99, maxPlayers: 100, online: players !== null });

describe('checkSeries', () => {
  it('breaks the line where the server was offline', () => {
    const s = checkSeries([check(24, 5), check(6, 10), check(4, null), check(2, 20), check(0, 30)], '24h')!;
    expect(s.runs.map((r) => r.map((p) => p.players))).toEqual([[5], [10], [20, 30]]);
    expect(s.missingUntil).toBeNull();
  });

  it('bridges every break', () => {
    const offline = checkSeries([check(24, 5), check(22, 7), check(4, 10), check(3, null), check(2, null), check(0, 20)], '24h')!;
    expect(offline.bridges.map((b) => b.map((p) => p.players))).toEqual([[7, 10], [10, 20]]);
    // Only the 18 hours without any check are unseen; the unanswered checks have their own place.
    expect(offline.unseen).toEqual([{ from: NOW - 22 * HOUR, to: NOW - 4 * HOUR }]);
  });

  it('breaks the line where checks are missing', () => {
    const s = checkSeries([check(12, 1), check(10, 2), check(2, 3), check(0, 4)], '24h')!;
    expect(s.runs.map((r) => r.length)).toEqual([2, 2]);
  });

  it('tells what was not recorded yet and leaves out older checks', () => {
    const points = [check(48, 1), check(2, 2), check(0, 3)];
    expect(checkSeries(points, '7d')!.missingUntil).toBe(NOW - 48 * HOUR);
    expect(checkSeries(points, '24h')!.points).toHaveLength(2);
    expect(checkSeries([], '24h')).toBeNull();
  });
});

describe('timeAxis', () => {
  it('marks round hours, or days', () => {
    const to = new Date(2026, 11, 23, 9, 52).getTime();
    const day = timeAxis(to - 24 * HOUR, to, '24h');
    expect(day.lines.map((l) => new Date(l).getHours())).toEqual([12, 18, 0, 6]);
    expect(day.labels).toEqual(day.lines);
    const week = timeAxis(to - 7 * 24 * HOUR, to, '7d');
    expect(week.lines.map((l) => new Date(l).getDate())).toEqual([17, 18, 19, 20, 21, 22, 23]);
    // 16 Dec from 09:52 is named, 23 Dec until 09:52 is not.
    expect(week.labels.map((l) => new Date(l).getDate())).toEqual([16, 17, 18, 19, 20, 21, 22]);
  });
});

describe('daySeries', () => {
  it('fills 30 days up to the newest', () => {
    const s = daySeries([{ date: '2026-12-19', avg: 3, peak: 8 }, { date: '2026-12-21', avg: 4, peak: 9 }])!;
    expect(s.days).toHaveLength(30);
    expect(s.days[0]!.date).toBe('2026-11-22');
    expect(s.days.slice(-3).map((d) => d.peak)).toEqual([8, null, 9]);
    expect(s.missing).toBe(27);
    expect(daySeries([])).toBeNull();
  });
});

describe('playerSummary', () => {
  it('leaves out checks without an answer', () => {
    const points = [check(100, 60), check(4, null), check(2, 10), check(0, 20)];
    expect(playerSummary({ points, daily: [], peak24h: null })).toEqual({ peakDay: 20, averageWeek: 30, peakWeek: 60 });
    expect(playerSummary({ points: [], daily: [], peak24h: null })).toEqual({ peakDay: null, averageWeek: null, peakWeek: null });
  });
});

it('scaleTop rounds up to a clean number', () => {
  expect([0, 5, 7, 58, 100, 240, 1200].map(scaleTop)).toEqual([5, 5, 8, 60, 100, 300, 1500]);
});
