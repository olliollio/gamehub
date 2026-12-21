import { describe, expect, it } from 'vitest';
import { blueprintWipeInName, estimateNextWipe, forceWipeOf, nextForceWipe } from '../src/rust-wipe.js';
import { DEFAULT_RUST_FILTER, matchesRustFilter } from '../src/rust-filter.js';

const H = 3_600_000;
const D = 24 * H;

describe('force wipe', () => {
  it('is the first Thursday, 19:00 London time', () => {
    // January 2027: Thu 7 Jan, winter time = 19:00 UTC.
    expect(new Date(forceWipeOf(2027, 0)).toISOString()).toBe('2027-01-07T19:00:00.000Z');
    // July 2027: Thu 1 Jul, summer time = 18:00 UTC.
    expect(new Date(forceWipeOf(2027, 6)).toISOString()).toBe('2027-07-01T18:00:00.000Z');
    // December 2026 starts on a Tuesday: Thu 3 Dec.
    expect(new Date(forceWipeOf(2026, 11)).toISOString()).toBe('2026-12-03T19:00:00.000Z');
  });

  it('moves on to next month once this one is over, and stays "now" for two hours', () => {
    expect(nextForceWipe(Date.UTC(2026, 11, 21))).toBe(forceWipeOf(2027, 0));
    const wipe = forceWipeOf(2027, 0);
    expect(nextForceWipe(wipe + H)).toBe(wipe);
    expect(nextForceWipe(wipe + H, 0)).toBe(forceWipeOf(2027, 1));
    expect(nextForceWipe(wipe + 3 * H)).toBe(forceWipeOf(2027, 1));
  });
});

describe('estimateNextWipe', () => {
  const now = Date.UTC(2026, 11, 21, 12); // Mon 21 Dec 2026
  const force = forceWipeOf(2027, 0);

  it('adds the cycle to the last wipe', () => {
    const last = now - 3 * D;
    expect(estimateNextWipe({ lastWipe: last, wipeCycle: 'weekly' }, now)).toEqual({ at: last + 7 * D, kind: 'estimate' });
    expect(estimateNextWipe({ lastWipe: last, wipeCycle: 'biweekly' }, now)).toEqual({ at: last + 14 * D, kind: 'estimate' });
  });

  it('skips a wipe the server missed by a few days, gives up after two', () => {
    const last = now - 9 * D;
    expect(estimateNextWipe({ lastWipe: last, wipeCycle: 'weekly' }, now)).toEqual({ at: last + 14 * D, kind: 'estimate' });
    expect(estimateNextWipe({ lastWipe: now - 20 * D, wipeCycle: 'weekly' }, now)).toEqual({ at: force, kind: 'latest' });
  });

  it('never goes past the force wipe', () => {
    const late = Date.UTC(2026, 11, 30, 12);
    expect(estimateNextWipe({ lastWipe: late - D, wipeCycle: 'biweekly' }, late)).toEqual({ at: force, kind: 'force' });
    expect(estimateNextWipe({ lastWipe: now - D, wipeCycle: 'monthly' }, now)).toEqual({ at: force, kind: 'force' });
    expect(estimateNextWipe({ lastWipe: now - D, wipeCycle: null }, now)).toEqual({ at: force, kind: 'latest' });
    expect(estimateNextWipe(null, now)).toEqual({ at: force, kind: 'latest' });
  });

  it('filters on the next wipe', () => {
    const info = { lastWipe: now - 6.5 * D, wipeCycle: 'weekly' as const, teamLimit: null, gatherRate: null, modes: [], region: null, queue: 0 };
    expect(matchesRustFilter(info, { ...DEFAULT_RUST_FILTER, wipesWithinDays: 1 }, now)).toBe(true);
    expect(matchesRustFilter({ ...info, lastWipe: now - 2 * D }, { ...DEFAULT_RUST_FILTER, wipesWithinDays: 1 }, now)).toBe(false);
    expect(matchesRustFilter({ ...info, lastWipe: now - 2 * D }, { ...DEFAULT_RUST_FILTER, wipesWithinDays: 7 }, now)).toBe(true);
  });
});

describe('blueprintWipeInName', () => {
  it('reads BP / full wipes from the name', () => {
    expect(blueprintWipeInName('WARBANDITS.GG 2X |Solo/Duo/Trio|X2 JUST FULLWIPED')).toBe(true);
    expect(blueprintWipeInName('Rusty Moose |EU Monthly| BP Wipe 17.12')).toBe(true);
    expect(blueprintWipeInName('Some server | Full Wipe today')).toBe(true);
    expect(blueprintWipeInName('Atlas - EU 2X Medium | Vanilla+ | No BP Wipes')).toBe(false);
    expect(blueprintWipeInName('Rustoria.co - EU Long')).toBe(null);
    expect(blueprintWipeInName('Fullbright PvE')).toBe(null);
  });
});
