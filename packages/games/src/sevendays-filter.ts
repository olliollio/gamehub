import type { SevenDaysServerInfo } from './sevendays.js';

/** Browse filters for 7 Days to Die servers, read from the settings in the Steam list (see sevendays.ts). */
export interface SevenDaysFilter {
  mode: 'any' | 'pve' | 'pvp';
  /** World at most this many in-game days old; 0 = any. */
  maxDay: number;
  /** XP multiplier at least this many percent; 0 = any. */
  minXp: number;
  /** Loot abundance at least this many percent; 0 = any. */
  minLoot: number;
  /** Blood moon every N days: 'default' = 7, 'longer' = more than 7 or off; 'any'. */
  bloodMoon: 'any' | 'default' | 'longer' | 'shorter';
  /** Region from the server's IP (GameHub service). */
  region: string | 'any';
  /** Game version as shown ("3.5"). */
  version: string | 'any';
}

export const DEFAULT_SEVEN_DAYS_FILTER: SevenDaysFilter = { mode: 'any', maxDay: 0, minXp: 0, minLoot: 0, bloodMoon: 'any', region: 'any', version: 'any' };

export function isDefaultSevenDaysFilter(f: SevenDaysFilter): boolean {
  return (Object.keys(DEFAULT_SEVEN_DAYS_FILTER) as Array<keyof SevenDaysFilter>).every((k) => f[k] === DEFAULT_SEVEN_DAYS_FILTER[k]);
}

/** The parts of a list entry the filter looks at. */
export interface SevenDaysFilterTarget {
  info?: SevenDaysServerInfo | null;
  region?: string | null;
  version?: string | null;
}

/** True when a server passes every set filter. Unknown values only pass "any". */
export function matchesSevenDaysFilter(s: SevenDaysFilterTarget, f: SevenDaysFilter): boolean {
  if (isDefaultSevenDaysFilter(f)) return true;
  if (f.region !== 'any' && s.region !== f.region) return false;
  if (f.version !== 'any' && s.version !== f.version) return false;
  const info = s.info;
  if (f.mode !== 'any') {
    if (info?.killingMode == null) return false;
    if ((info.killingMode === 0) !== (f.mode === 'pve')) return false;
  }
  if (f.maxDay > 0 && (info?.day == null || info.day > f.maxDay)) return false;
  if (f.minXp > 0 && (info?.xp == null || info.xp < f.minXp)) return false;
  if (f.minLoot > 0 && (info?.loot == null || info.loot < f.minLoot)) return false;
  if (f.bloodMoon !== 'any') {
    const every = info?.bloodMoonEvery;
    if (every == null) return false;
    if (f.bloodMoon === 'default' && every !== 7) return false;
    if (f.bloodMoon === 'longer' && !(every === 0 || every > 7)) return false;
    if (f.bloodMoon === 'shorter' && !(every > 0 && every < 7)) return false;
  }
  return true;
}
