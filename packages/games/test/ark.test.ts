import { describe, expect, it } from 'vitest';
import { DEFAULT_ARK_FILTER, matchesArkFilter } from '../src/ark-filter.js';
import { arkCrossplay, arkJoinCommand, type ArkServerInfo } from '../src/ark.js';

describe('ARK values', () => {
  it('tells crossplay servers', () => {
    expect(arkCrossplay(['PC'])).toBe(false);
    expect(arkCrossplay(['PC', 'PS5'])).toBe(true);
    expect(arkCrossplay(['PC', 'WINGDK'])).toBe(true);
  });
  it('builds the console command', () => {
    expect(arkJoinCommand('1.2.3.4:7777')).toBe('open 1.2.3.4:7777');
    expect(arkJoinCommand('1.2.3.4:7777', ' secret ')).toBe('open 1.2.3.4:7777?secret');
    expect(arkJoinCommand('1.2.3.4:7777', '')).toBe('open 1.2.3.4:7777');
  });
});

describe('matchesArkFilter', () => {
  const info = (p: Partial<ArkServerInfo>): ArkServerInfo => ({
    official: false,
    pve: true,
    password: false,
    battleye: true,
    platforms: ['PC'],
    cluster: false,
    day: 1,
    modCount: 0,
    ...p,
  });
  it('filters by mode, kind, mods, platform and map', () => {
    const s = { info: info({ pve: true, modCount: 3, platforms: ['PC', 'PS5'] }), map: 'The Island', region: 'eu', version: '103.5' };
    expect(matchesArkFilter(s, DEFAULT_ARK_FILTER)).toBe(true);
    expect(matchesArkFilter(s, { ...DEFAULT_ARK_FILTER, mode: 'pve' })).toBe(true);
    expect(matchesArkFilter(s, { ...DEFAULT_ARK_FILTER, mode: 'pvp' })).toBe(false);
    expect(matchesArkFilter(s, { ...DEFAULT_ARK_FILTER, kind: 'official' })).toBe(false);
    expect(matchesArkFilter(s, { ...DEFAULT_ARK_FILTER, mods: 'modded' })).toBe(true);
    expect(matchesArkFilter(s, { ...DEFAULT_ARK_FILTER, mods: 'vanilla' })).toBe(false);
    expect(matchesArkFilter(s, { ...DEFAULT_ARK_FILTER, platform: 'crossplay' })).toBe(true);
    expect(matchesArkFilter(s, { ...DEFAULT_ARK_FILTER, platform: 'pc' })).toBe(false);
    expect(matchesArkFilter(s, { ...DEFAULT_ARK_FILTER, map: 'Ragnarok' })).toBe(false);
    expect(matchesArkFilter(s, { ...DEFAULT_ARK_FILTER, version: '103.5', region: 'eu' })).toBe(true);
  });
  it('lets unknown values pass only "any"', () => {
    const s = { info: null, map: 'The Island' };
    expect(matchesArkFilter(s, DEFAULT_ARK_FILTER)).toBe(true);
    expect(matchesArkFilter(s, { ...DEFAULT_ARK_FILTER, mode: 'pve' })).toBe(false);
  });
});
