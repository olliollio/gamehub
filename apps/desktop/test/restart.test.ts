import { describe, expect, it } from 'vitest';
import { nextRestart, restartSoon } from '../src/renderer/src/lib/restart';

const MIN = 60_000;
const NOW = 1_798_000_000_000;

describe('restart times', () => {
  it('takes the time from the list while it is still ahead', () => {
    expect(nextRestart({ restartEveryMin: 240, nextRestartAt: NOW + 25 * MIN }, NOW)).toBe(NOW + 25 * MIN);
  });

  it('counts on by the interval when the list is older', () => {
    const plan = { restartEveryMin: 120, nextRestartAt: NOW - 250 * MIN };
    expect(nextRestart(plan, NOW)).toBe(NOW + 110 * MIN);
    expect(nextRestart({ ...plan, nextRestartAt: NOW }, NOW)).toBe(NOW + 120 * MIN);
  });

  it('knows nothing without a time, or once it passed without an interval', () => {
    expect(nextRestart(undefined, NOW)).toBeNull();
    expect(nextRestart({ restartEveryMin: 360 }, NOW)).toBeNull();
    expect(nextRestart({ nextRestartAt: NOW - MIN }, NOW)).toBeNull();
  });

  it('warns only shortly before a restart', () => {
    expect(restartSoon({ restartEveryMin: 240, nextRestartAt: NOW + 4 * MIN }, NOW)).toBe(4 * MIN);
    expect(restartSoon({ restartEveryMin: 240, nextRestartAt: NOW + 11 * MIN }, NOW)).toBeNull();
    expect(restartSoon({ restartEveryMin: 240, nextRestartAt: NOW - MIN }, NOW)).toBeNull();
  });
});
