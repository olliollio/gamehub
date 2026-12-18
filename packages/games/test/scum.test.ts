import { describe, expect, it } from 'vitest';
import { DEFAULT_SCUM_FILTER, matchesScumFilter } from '../src/scum-filter.js';
import { scumGameTime, scumPlaystyle, scumVersion, type ScumServerInfo } from '../src/scum.js';

describe('SCUM values', () => {
  it('names the play styles', () => {
    expect([0, 1, 2, 3, -1].map(scumPlaystyle)).toEqual(['pve', 'pvp', 'pvpve', null, null]);
    expect(['PVE', 'PvP', 'PvPvE', 'pvp-pve', 'pve/pvp'].map(scumPlaystyle)).toEqual(['pve', 'pvp', 'pvpve', 'pvpve', null]);
  });
  it('reads the in-game time', () => {
    expect(scumGameTime(18.15)).toBe('18:09');
    expect(scumGameTime('1:05')).toBe('01:05');
    expect(scumGameTime(25)).toBeNull();
    expect(scumGameTime('noon')).toBeNull();
  });
  it('drops the build number from the version', () => {
    expect(scumVersion('1.3.6.4.182282')).toBe('1.3.6.4');
    expect(scumVersion('1.3.6.4')).toBe('1.3.6.4');
  });
});

describe('matchesScumFilter', () => {
  const info = (p: Partial<ScumServerInfo>): ScumServerInfo => ({ playstyle: null, official: null, password: null, gameTime: null, ...p });
  it('filters by play style, official and region', () => {
    const pve = { info: info({ playstyle: 'pve', official: false }), region: 'eu', version: '1.3.6.4' };
    expect(matchesScumFilter(pve, DEFAULT_SCUM_FILTER)).toBe(true);
    expect(matchesScumFilter(pve, { ...DEFAULT_SCUM_FILTER, playstyle: 'pve' })).toBe(true);
    expect(matchesScumFilter(pve, { ...DEFAULT_SCUM_FILTER, playstyle: 'pvp' })).toBe(false);
    expect(matchesScumFilter(pve, { ...DEFAULT_SCUM_FILTER, kind: 'community' })).toBe(true);
    expect(matchesScumFilter(pve, { ...DEFAULT_SCUM_FILTER, kind: 'official' })).toBe(false);
    expect(matchesScumFilter(pve, { ...DEFAULT_SCUM_FILTER, region: 'us-east' })).toBe(false);
    expect(matchesScumFilter({ info: null }, { ...DEFAULT_SCUM_FILTER, kind: 'official' })).toBe(false);
  });
});
