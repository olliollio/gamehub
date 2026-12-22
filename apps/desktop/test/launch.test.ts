import { describe, expect, it, vi } from 'vitest';
import type { DownloadQueueItem } from '../src/shared/ipc';

vi.stubGlobal('window', { gamehub: {} });
const { summarise, sizePair, launchTime } = await import('../src/renderer/src/lib/preparing');
const { launchShare } = await import('../src/renderer/src/lib/launch');

const item = (workshopId: string, state: DownloadQueueItem['state'], bytesDone: number, bytesTotal: number): DownloadQueueItem => ({
  workshopId, state, bytesDone, bytesTotal, name: `Mod ${workshopId}`, kind: 'install', priority: true, speed: 0, etaSeconds: null, addedAt: 0, startedAt: null, finishedAt: null, message: null,
});

describe('launch screen progress', () => {
  it('adds up all mods and names the one with bytes coming in', () => {
    const sum = summarise(['1', '2', '3'], [item('1', 'done', 100, 100), item('2', 'downloading', 0, 100), item('3', 'downloading', 50, 200)]);
    expect(sum).toMatchObject({ share: 150 / 400, bytesLeft: 250, current: { name: 'Mod 3', done: 50, total: 200 }, failed: 0 });
  });

  it('does not take a queue that lists nothing yet for a finished download', () => {
    expect(summarise(['1'], []).share).toBe(0);
  });

  it('counts a finished mod that was cleared from the queue as done, a skipped one not at all', () => {
    const sum = summarise(['1', '2', '3'], [item('2', 'queued', 0, 100), item('3', 'skipped', 0, 500)], new Set(['1', '2', '3']));
    expect(sum.bytesLeft).toBe(100);
  });

  it('writes the unit once when both sizes share it', () => {
    expect(sizePair(3.2 * 1024 ** 3, 5.4 * 1024 ** 3)).toEqual({ done: '3.2', total: '5.4 GB' });
    expect(sizePair(15 * 1024 ** 2, 5.4 * 1024 ** 3)).toEqual({ done: '15.0 MB', total: '5.4 GB' });
    expect(sizePair(0, 5.4 * 1024 ** 3)).toEqual({ done: '0', total: '5.4 GB' });
    expect(launchTime(11 * 60)).toBe('11MIN');
  });

  it('never fills the start bar before the window is open', () => {
    expect(launchShare(0, 60_000)).toBe(0);
    expect(launchShare(30_000, 60_000)).toBeCloseTo(0.45);
    expect(launchShare(3_600_000, 60_000)).toBeLessThan(1);
  });
});
