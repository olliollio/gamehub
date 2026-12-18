import { describe, expect, it } from 'vitest';
import { DEFAULT_SEVEN_DAYS_FILTER, matchesSevenDaysFilter } from '../src/sevendays-filter.js';
import { parseSevenDaysTags, sevenDaysVersion } from '../src/sevendays.js';

// Real Steam list entries (Dec 2026) with the values their A2S rules showed at the same time.
const VORTEX = 'PAIDAAwAALKvsAMSA6QBB4ACAzQeAgAAIKQBAAADAgQAiwGkAaQBpAEHAAFBAJSkAxIYKoCAAQcFMhSTHA==';
const PASSWORD_PVP = 'PAADAAgAAre9pAISA6QBB4ABBSkHAAQEHqgPAgEDAwQEpAGWAqQBpAEHAAEtAJSkAw8FFIBgDgSWAjzTEQ==';
const HALF_LOOT_PASSWORD = 'uAEBAAAgAACHvdgBFAMyB4gDAymnDwIAABQyAAADAwQBpAGkAaQBpAEHAAEtAL7zBAYKEIBwQQgyFNMV';
/** Game V 2.6: one extra number at the front of the row. */
const V26 = 'A7gBAQMAEAAAq7WpARIApAEegAEFKQcABAQypAEAAAICAwCkAaQBpAGkAQoACC0AmqUDGwMegIABQQgypAGTEQ==';

describe('parseSevenDaysTags', () => {
  it('reads the settings of a V 3.5 server', () => {
    expect(parseSevenDaysTags(VORTEX, 26900, 42)).toEqual({
      day: 148,
      hour: 14,
      killingMode: 0,
      bloodMoonEvery: 7,
      xp: 75,
      loot: 100,
      dayLength: 60,
      worldSize: 8192,
      landClaims: 3,
      maxZombies: 128,
      eac: true,
      password: false,
    });
  });

  it('reads PvP, password and EAC flags', () => {
    expect(parseSevenDaysTags(PASSWORD_PVP, 26900, 20)).toMatchObject({ killingMode: 2, eac: false, password: true });
    expect(parseSevenDaysTags(HALF_LOOT_PASSWORD, 40190, 16)).toMatchObject({ killingMode: 0, loot: 50, eac: true, password: true });
  });

  it('finds the shifted row of V 2.x servers but leaves their flags unknown', () => {
    expect(parseSevenDaysTags(V26, 26970, 30)).toMatchObject({ day: 58, killingMode: 0, bloodMoonEvery: 10, xp: 100, dayLength: 120, eac: false, password: true });
  });

  it('gives nothing when the row does not line up', () => {
    expect(parseSevenDaysTags(VORTEX, 26901, 42)).toBeNull();
    expect(parseSevenDaysTags('not base64!', 26900, 42)).toBeNull();
    expect(parseSevenDaysTags('', 26900, 42)).toBeNull();
  });
});

describe('sevenDaysVersion', () => {
  it.each([
    ['01.03.50', '3.5'],
    ['01.03.40', '3.4'],
    ['01.02.06', '2.6'],
    ['01.01.04', '1.4'],
    ['weird', 'weird'],
  ])('%s → %s', (raw, shown) => expect(sevenDaysVersion(raw)).toBe(shown));
});

describe('matchesSevenDaysFilter', () => {
  const info = parseSevenDaysTags(VORTEX, 26900, 42);
  const f = DEFAULT_SEVEN_DAYS_FILTER;
  it('filters by mode, world age, XP, loot, blood moon, region and version', () => {
    const s = { info, region: 'ru', version: '3.5' };
    expect(matchesSevenDaysFilter(s, f)).toBe(true);
    expect(matchesSevenDaysFilter(s, { ...f, mode: 'pve' })).toBe(true);
    expect(matchesSevenDaysFilter(s, { ...f, mode: 'pvp' })).toBe(false);
    expect(matchesSevenDaysFilter(s, { ...f, maxDay: 7 })).toBe(false);
    expect(matchesSevenDaysFilter(s, { ...f, minXp: 100 })).toBe(false);
    expect(matchesSevenDaysFilter(s, { ...f, minLoot: 100 })).toBe(true);
    expect(matchesSevenDaysFilter(s, { ...f, bloodMoon: 'default' })).toBe(true);
    expect(matchesSevenDaysFilter(s, { ...f, bloodMoon: 'longer' })).toBe(false);
    expect(matchesSevenDaysFilter(s, { ...f, region: 'eu' })).toBe(false);
    expect(matchesSevenDaysFilter(s, { ...f, version: '2.6' })).toBe(false);
    // unknown settings only pass "any"
    expect(matchesSevenDaysFilter({ info: null }, { ...f, mode: 'pve' })).toBe(false);
  });
});
