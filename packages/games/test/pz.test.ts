import { describe, expect, it } from 'vitest';
import { DEFAULT_PZ_FILTER, matchesPzFilter } from '../src/pz-filter.js';
import { parsePzKeywords, pzBranch, type PzServerInfo } from '../src/pz.js';

describe('Project Zomboid keywords', () => {
  it('reads the flags and the build', () => {
    expect(parsePzKeywords(';modded;closed;pvp;VERSION:42.23.0')).toEqual({ pvp: true, modded: true, whitelist: true, build: '42.23.0', leftOut: false });
    expect(parsePzKeywords([';vanilla;VERSION:41.78.16'])).toEqual({ pvp: false, modded: false, whitelist: false, build: '41.78.16', leftOut: false });
    expect(parsePzKeywords('hidden;hosted;vanilla;VERSION:42.23.0').leftOut).toBe(true);
    expect(parsePzKeywords(';modded;VERSION:junk!').build).toBeNull();
    expect(parsePzKeywords('')).toEqual({ pvp: null, modded: null, whitelist: null, build: null, leftOut: false });
  });

  it('names the branch', () => {
    expect(['42.13.1', '41.78.16', '42.0.0-RC4', '', '1'].map(pzBranch)).toEqual(['42', '41', '42', null, null]);
  });
});

describe('matchesPzFilter', () => {
  const info = (p: Partial<PzServerInfo>): PzServerInfo => ({ pvp: null, modded: null, whitelist: null, password: null, ...p });
  const pve = { info: info({ pvp: false, modded: true, whitelist: false }), region: 'eu', version: '42.13.1' };

  it('passes what is set and drops the unknown', () => {
    expect(matchesPzFilter(pve, DEFAULT_PZ_FILTER)).toBe(true);
    expect(matchesPzFilter(pve, { ...DEFAULT_PZ_FILTER, mode: 'pve', mods: 'modded', access: 'open' })).toBe(true);
    expect(matchesPzFilter(pve, { ...DEFAULT_PZ_FILTER, mode: 'pvp' })).toBe(false);
    expect(matchesPzFilter(pve, { ...DEFAULT_PZ_FILTER, mods: 'vanilla' })).toBe(false);
    expect(matchesPzFilter(pve, { ...DEFAULT_PZ_FILTER, version: '41.78.16' })).toBe(false);
    expect(matchesPzFilter(pve, { ...DEFAULT_PZ_FILTER, region: 'us-east' })).toBe(false);
    expect(matchesPzFilter({ info: info({ whitelist: true }) }, { ...DEFAULT_PZ_FILTER, access: 'open' })).toBe(false);
    expect(matchesPzFilter({ info: null }, { ...DEFAULT_PZ_FILTER, mode: 'pve' })).toBe(false);
  });
});
