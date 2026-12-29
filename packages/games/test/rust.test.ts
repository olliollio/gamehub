import { describe, expect, it } from 'vitest';
import { parseGatherRate, parseRustTags } from '../src/rust.js';

describe('parseRustTags', () => {
  it('reads wipe, cycle, team limit, region, queue and modes', () => {
    const info = parseRustTags(
      'mp1000,cp981,ptrak,qp12,$ruk1,v2636,^m,^v,EU,born1795712288,gmvanilla,cs127141-fe2632524fa,ts16,^o^z,modded',
      'Atlas - EU 2X Monthly | Vanilla+',
    );
    expect(info).toMatchObject({ lastWipe: 1795712288000, wipeCycle: 'monthly', teamLimit: 16, region: 'EU', queue: 12, gatherRate: 2 });
    expect(info.modes.sort()).toEqual(['modded', 'vanilla']);
  });

  it('tells the server types apart', () => {
    expect(parseRustTags('^c,^e,^k,^z').modes).toEqual(['creative', 'minigame', 'builds', 'modded']);
    expect(parseRustTags('^d^i^j').modes).toEqual(['training', 'battlefield', 'broyale']);
    expect(parseRustTags('^m,gmprimitive').modes).toEqual(['primitive']);
    expect(parseRustTags('^m,sc3').modes).toEqual(['secure']);
    expect(parseRustTags('^m,sc2').modes).toEqual([]);
  });

  it('treats vanilla servers without a rate as 1x and knows no-limit teams', () => {
    const info = parseRustTags(['^b', '^v', 'ts0', 'NA'], '[EU] Facepunch 2');
    expect(info).toMatchObject({ wipeCycle: 'biweekly', teamLimit: 0, gatherRate: 1, region: 'NA' });
  });
});

describe('parseGatherRate', () => {
  it.each([
    ['MIRAGE RUST | MIDDLE 2x | VANILLA+', 2],
    ['MICRO-RUST x50 - x100 MAX 5', 50],
    ['Rusty 1.5x Solo', 1.5],
    ['Vital Performance | 10X', 10],
    ['Box1x2 Arena', null],
    ['Rust Hungary PVE', null],
  ])('%s → %s', (name, rate) => {
    expect(parseGatherRate(name)).toBe(rate);
  });
});
