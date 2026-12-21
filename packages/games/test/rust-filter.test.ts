import { describe, expect, it } from 'vitest';
import { DEFAULT_RUST_FILTER, isDefaultRustFilter, matchesRustFilter, rateBucket, teamLabel, wipeAge } from '../src/rust-filter.js';
import type { RustServerInfo } from '../src/rust.js';

const NOW = Date.UTC(2026, 11, 1, 12);
const info = (p: Partial<RustServerInfo> = {}): RustServerInfo => ({
  lastWipe: NOW - 2 * 86_400_000,
  wipeCycle: 'weekly',
  teamLimit: 2,
  gatherRate: 2,
  modes: ['vanilla'],
  region: 'EU',
  queue: 0,
  ...p,
});

describe('matchesRustFilter', () => {
  it('lets everything through with the default filter, even unknown servers', () => {
    expect(isDefaultRustFilter(DEFAULT_RUST_FILTER)).toBe(true);
    expect(matchesRustFilter(undefined, DEFAULT_RUST_FILTER, NOW)).toBe(true);
  });

  it('filters by wipe age and cycle', () => {
    expect(matchesRustFilter(info(), { ...DEFAULT_RUST_FILTER, wipedWithinDays: 3 }, NOW)).toBe(true);
    expect(matchesRustFilter(info(), { ...DEFAULT_RUST_FILTER, wipedWithinDays: 1 }, NOW)).toBe(false);
    expect(matchesRustFilter(info({ lastWipe: null }), { ...DEFAULT_RUST_FILTER, wipedWithinDays: 7 }, NOW)).toBe(false);
    expect(matchesRustFilter(info(), { ...DEFAULT_RUST_FILTER, wipeCycle: 'monthly' }, NOW)).toBe(false);
  });

  it('filters by team limit, gather rate, mode and region', () => {
    expect(matchesRustFilter(info(), { ...DEFAULT_RUST_FILTER, team: 'duo' }, NOW)).toBe(true);
    expect(matchesRustFilter(info(), { ...DEFAULT_RUST_FILTER, team: 'solo' }, NOW)).toBe(false);
    expect(matchesRustFilter(info({ teamLimit: 0 }), { ...DEFAULT_RUST_FILTER, team: 'nolimit' }, NOW)).toBe(true);
    expect(matchesRustFilter(info({ gatherRate: 1.5 }), { ...DEFAULT_RUST_FILTER, rate: '2x' }, NOW)).toBe(true);
    expect(matchesRustFilter(info({ gatherRate: null }), { ...DEFAULT_RUST_FILTER, rate: '1x' }, NOW)).toBe(false);
    expect(matchesRustFilter(info({ modes: ['pve', 'modded'] }), { ...DEFAULT_RUST_FILTER, mode: 'pve' }, NOW)).toBe(true);
    expect(matchesRustFilter(info(), { ...DEFAULT_RUST_FILTER, mode: 'pve' }, NOW)).toBe(false);
    expect(matchesRustFilter(info({ modes: ['pve', 'modded'] }), { ...DEFAULT_RUST_FILTER, pvp: 'pve' }, NOW)).toBe(true);
    expect(matchesRustFilter(info({ modes: ['pve', 'modded'] }), { ...DEFAULT_RUST_FILTER, pvp: 'pvp' }, NOW)).toBe(false);
    expect(matchesRustFilter(info({ modes: ['modded'] }), { ...DEFAULT_RUST_FILTER, pvp: 'pvp' }, NOW)).toBe(true);
    expect(matchesRustFilter(info(), { ...DEFAULT_RUST_FILTER, region: 'NA' }, NOW)).toBe(false);
  });
});

describe('helpers', () => {
  it.each([
    [1, '1x'],
    [1.5, '2x'],
    [3, '3x'],
    [4, '5x'],
    [10, '10x'],
    [1000, '10x'],
    [null, null],
  ])('rateBucket(%s) = %s', (rate, bucket) => {
    expect(rateBucket(rate as number | null)).toBe(bucket);
  });

  it('formats wipe age and team size', () => {
    expect(wipeAge(NOW - 30 * 60_000, NOW)).toBe('30 min ago');
    expect(wipeAge(NOW - 5 * 3_600_000, NOW)).toBe('5 h ago');
    expect(wipeAge(NOW - 3 * 86_400_000, NOW)).toBe('3 d ago');
    expect(wipeAge(null, NOW)).toBeNull();
    expect(teamLabel(0)).toBe('No limit');
    expect(teamLabel(3)).toBe('Trio');
    expect(teamLabel(8)).toBe('Max 8');
  });
});
