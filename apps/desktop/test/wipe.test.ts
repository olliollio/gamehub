import { describe, expect, it } from 'vitest';
import { isFreshWipe, parseRestartHours, parseWipe, wipeLabel } from '../src/renderer/src/lib/wipe';

const NOW = new Date(2026, 11, 1, 12, 0).getTime(); // 1 Dec 2026, noon
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();
const at = (name: string) => {
  const w = parseWipe(name, NOW);
  return w?.kind === 'date' ? w.at : w;
};

describe('parseWipe', () => {
  it('reads day.month dates', () => {
    expect(at('SUETA RU | 3PP | PVP MORE LOOT | WIPE 14.11')).toBe(day(2026, 11, 14));
    expect(at('ayZ | PvP | WIPE 26.10.2026')).toBe(day(2026, 10, 26));
    expect(at('PVE/PVP Fresh Wipe 29.11.26')).toBe(day(2026, 11, 29));
    expect(at('Namalsk PVE | Wiped [17-10]')).toBe(day(2026, 10, 17));
    expect(at('4Max | WIPED 1-11')).toBe(day(2026, 11, 1));
    expect(at('X|MOD|16.10.WIPE')).toBe(day(2026, 10, 16));
  });

  it('reads US-style and named months', () => {
    expect(at('100k start | Wiped 11/14')).toBe(day(2026, 11, 14));
    expect(at('AU 1PP | WIPED 13/11')).toBe(day(2026, 11, 13));
    expect(at('Stamina|PVP|WIPED Nov 19th')).toBe(day(2026, 11, 19));
    expect(at('1PP | WIPED OCT 15 | NO MODS')).toBe(day(2026, 10, 15));
    expect(at('CHERNO|FRESH-WIPED 15 OCT')).toBe(day(2026, 10, 15));
    expect(at('PVE|Fresh Wipe 15 OKT|Synced')).toBe(day(2026, 10, 15));
    expect(at('Vanilla+ 1PP - WIPED November 28')).toBe(day(2026, 11, 28));
    expect(at('ONLY | FRESH WIPE 18th OCT')).toBe(day(2026, 10, 18));
  });

  it('ignores announced and stale dates, and reads US style with dashes', () => {
    // 10 Dec is still ahead: an announcement, and last year's 10 Dec would be a stale name.
    expect(parseWipe('FURYDAYZ 3PP | CHERNARUS | WIPE 10.12', NOW)).toBeNull();
    expect(at('Frozen Chaos  11-13 Wipe')).toBe(day(2026, 11, 13));
    expect(at('NAMALSK WIPE-26out VANILLA')).toBe(day(2026, 10, 26));
    expect(at('lastwipe 28.11.2026')).toBe(day(2026, 11, 28));
    expect(parseWipe('OtherDayzHardNoWipe', NOW)).toEqual({ kind: 'never' });
    expect(parseWipe('COLDWIND | WITHOUT WIPE', NOW)).toEqual({ kind: 'never' });
  });

  it('reads last December in January', () => {
    expect(parseWipe('WIPE 20.12', new Date(2027, 0, 5).getTime())).toEqual({ kind: 'date', at: day(2026, 12, 20) });
  });

  it('knows fresh wipes without date and servers that never wipe', () => {
    expect(parseWipe('[EU/US] DAYLIGHT 37 / FRESH WIPE', NOW)).toEqual({ kind: 'fresh', today: false });
    expect(parseWipe('=WIPED TODAY= UPG DayZ #1', NOW)).toEqual({ kind: 'fresh', today: true });
    expect(parseWipe('NovaLand PvE NEW WIPE 1.30! SCI FI', NOW)).toEqual({ kind: 'fresh', today: false });
    expect(parseWipe('WLU | NO WIPE | 100% VANILLA', NOW)).toEqual({ kind: 'never' });
    expect(parseWipe('|Missions|NoWipe', NOW)).toEqual({ kind: 'never' });
    expect(parseWipe('KarmaKrew Chernarus #2 EU', NOW)).toBeNull();
  });
});

describe('labels', () => {
  it('says how long ago', () => {
    expect(wipeLabel({ kind: 'date', at: day(2026, 11, 29) }, NOW)).toBe('Wiped 2 days ago');
    expect(wipeLabel({ kind: 'date', at: day(2026, 11, 30) }, NOW)).toBe('Wiped yesterday');
    expect(wipeLabel({ kind: 'date', at: day(2026, 12, 1) }, NOW)).toBe('Wiped today');
    expect(wipeLabel({ kind: 'date', at: day(2026, 10, 1) }, NOW)).toBe('Wiped 2 months ago');
    expect(isFreshWipe({ kind: 'date', at: day(2026, 11, 25) }, NOW)).toBe(true);
    expect(isFreshWipe({ kind: 'date', at: day(2026, 11, 14) }, NOW)).toBe(false);
  });

  it('reads restart intervals', () => {
    expect(parseRestartHours('DayZ [RU/EU] | 4h restarts')).toBe(4);
    expect(parseRestartHours('Restart every 3 hours')).toBe(3);
    expect(parseRestartHours('[RS:AURORA] PVE+BOTS')).toBeNull();
  });
});
