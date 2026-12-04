import { describe, expect, it } from 'vitest';
import { findSuspicious, judgePlayers, requiredDlcs, type SuspectInput } from '../src/index.js';

const PRIVATE = ['battleye', 'external', 'privHive', 'mod'];
const OFFICIAL = ['battleye', 'shard000'];
let n = 0;
const server = (name: string, ip = `1.2.${n}.${n++}`, keywords = PRIVATE, players = 5, maxPlayers = 60): SuspectInput => ({
  address: `${ip}:2302`,
  ip,
  name,
  players,
  maxPlayers,
  keywords,
});

describe('findSuspicious', () => {
  it('leaves ordinary and official servers alone', () => {
    const list = [server('My Community #1 | PvE'), server('3761 | EUROPE - DE | 1st Person Only', '5.62.99.21', OFFICIAL)];
    expect(findSuspicious(list).size).toBe(0);
  });

  it('flags private servers named like official ones', () => {
    const s = server('3104 | CHINA - SH DeerIsle');
    expect(findSuspicious([s]).get(s.address)?.[0]).toMatch(/official/);
  });

  it('flags default names', () => {
    const list = [server('EXAMPLE NAME'), server('Hosted by GTXGaming.co.uk'), server('nitrado.net gameserver_bob')];
    expect(findSuspicious(list).size).toBe(3);
  });

  it('flags copies only when spread over several networks', () => {
    const sameHost = ['10.0.1.1', '10.0.1.2', '10.0.1.3', '10.0.1.4'].map((ip) => server('Bots PVE | Legenda', ip));
    expect(findSuspicious(sameHost).size).toBe(0);
    const copies = ['9.0.1.1', '9.0.2.1', '9.0.3.1', '9.0.4.1'].map((ip) => server('[PvE] Best Server EU', ip));
    expect(findSuspicious(copies).get(copies[0]!.address)).toEqual(['Same name as 3 other servers on other networks']);
  });

  it('flags farms of near-identical servers on one machine', () => {
    const farm = Array.from({ length: 10 }, (_, i) => ({ ...server(`Zone QA ${i}`, '7.7.7.7'), address: `7.7.7.7:${2302 + i}` }));
    expect(findSuspicious(farm).size).toBe(10);
    expect(findSuspicious(farm.slice(0, 9)).size).toBe(0);
  });

  it('flags impossible player counts and passes on the player check', () => {
    const full = server('Overfull', undefined, PRIVATE, 70, 60);
    const bots = { ...server('Bot land'), bots: 'likely bots' };
    const out = findSuspicious([full, bots]);
    expect(out.get(full.address)?.[0]).toMatch(/70 players on 60 slots/);
    expect(out.get(bots.address)).toEqual(['likely bots']);
  });
});

describe('judgePlayers', () => {
  const hours = (h: number) => h * 3600;
  it('accepts normal sessions', () => {
    expect(judgePlayers(40, Array.from({ length: 40 }, (_, i) => hours(i % 5)))).toBeNull();
  });
  it('flags players connected for days', () => {
    expect(judgePlayers(58, Array.from({ length: 58 }, () => hours(24 * 17)))).toMatch(/up to 17 days/);
  });
  it('flags inflated counts, but not an empty list', () => {
    expect(judgePlayers(60, [100, 200, 300])).toMatch(/Shows 60 players, but only 3/);
    expect(judgePlayers(60, [])).toBeNull();
  });
});

describe('requiredDlcs', () => {
  it('reads keywords and rule flags', () => {
    expect(requiredDlcs(['battleye', 'isDLC2'])).toEqual(['frostline']);
    expect(requiredDlcs([], 4)).toEqual(['badlands']);
    expect(requiredDlcs(['isDLC1'])).toEqual([]);
  });
});
