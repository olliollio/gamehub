import { describe, expect, it } from 'vitest';
import type { Settings } from '../src/shared/ipc';
import { byLastPlayed, lastServer, playedAgo } from '../src/renderer/src/lib/last-played';

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime();

describe('last played', () => {
  it('counts calendar days, with the time for today and yesterday', () => {
    const now = at(22, 9);
    expect(playedAgo(at(22, 8, 5), now)).toMatch(/^Today, 0?8:05/);
    // Less than 24 hours ago, but yesterday's date.
    expect(playedAgo(at(21, 23), now)).toMatch(/^Yesterday, 11:00/);
    expect(playedAgo(at(21, 0, 1), now)).toMatch(/^Yesterday, /);
    expect(playedAgo(at(20, 23, 59), now)).toBe('2 days ago');
    expect(playedAgo(at(1, 12), now)).toBe('3 wk ago');
  });

  it('sorts by the last join, servers without a time last either way', () => {
    const s = (port: number, lastJoined?: number) => ({ host: 'h', port, lastJoined });
    const servers = [s(1), s(2, 200), s(3, 300), s(4, 100)];
    expect(byLastPlayed(servers, -1).map((x) => x.port)).toEqual([3, 2, 4, 1]);
    expect(byLastPlayed(servers, 1).map((x) => x.port)).toEqual([4, 2, 3, 1]);
  });
});

describe('lastServer', () => {
  const settings = {
    recent: [{ host: '1.1.1.1', port: 1, lastJoined: 5 }, { host: '2.2.2.2', port: 2, lastJoined: 9 }, { host: '3.3.3.3', port: 3 }],
    rustRecent: [],
    scumRecent: [{ host: '4.4.4.4', port: 4 }],
  } as unknown as Settings;
  it('is the one joined last in that game', () => {
    expect(lastServer(settings, 'dayz')?.host).toBe('2.2.2.2');
    expect(lastServer(settings, 'scum')?.host).toBe('4.4.4.4');
  });
  it('is null before the first join', () => expect(lastServer(settings, 'rust')).toBeNull());
});
