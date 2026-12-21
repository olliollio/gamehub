import type { RustMode, RustServerInfo, WipeCycle } from './rust.js';
import { estimateNextWipe } from './rust-wipe.js';

/** Browse filters for Rust servers, all read from the Steam tags (see rust.ts). */
export interface RustFilter {
  /** Wiped within the last N days; 0 = any. */
  wipedWithinDays: number;
  /** Next wipe (estimated, see rust-wipe.ts) within N days; 0 = any. */
  wipesWithinDays: number;
  wipeCycle: WipeCycle | 'any';
  team: TeamFilter;
  rate: RateFilter;
  mode: RustMode | 'any';
  /** PvE servers carry the "pve" mode tag; every other Rust server is PvP. */
  pvp: 'any' | 'pvp' | 'pve';
  region: string | 'any';
}

export type TeamFilter = 'any' | 'solo' | 'duo' | 'trio' | 'quad' | 'nolimit';
export type RateFilter = 'any' | '1x' | '2x' | '3x' | '5x' | '10x';

export const DEFAULT_RUST_FILTER: RustFilter = { wipedWithinDays: 0, wipesWithinDays: 0, wipeCycle: 'any', team: 'any', rate: 'any', mode: 'any', pvp: 'any', region: 'any' };

const TEAM_SIZE: Record<Exclude<TeamFilter, 'any'>, number> = { solo: 1, duo: 2, trio: 3, quad: 4, nolimit: 0 };

/**
 * Gather rate buckets as players pick them: "2x" also covers 1.5x, "5x" covers 4x–5x and
 * "10x" everything from 6x up (10x, 100x, 1000x …).
 */
export function rateBucket(rate: number | null): Exclude<RateFilter, 'any'> | null {
  if (rate === null) return null;
  if (rate <= 1) return '1x';
  if (rate <= 2) return '2x';
  if (rate <= 3) return '3x';
  if (rate <= 5) return '5x';
  return '10x';
}

export function isDefaultRustFilter(f: RustFilter): boolean {
  return (Object.keys(DEFAULT_RUST_FILTER) as Array<keyof RustFilter>).every((k) => f[k] === DEFAULT_RUST_FILTER[k]);
}

/** True when a server passes every set filter. Unknown values only pass "any". */
export function matchesRustFilter(info: RustServerInfo | undefined | null, f: RustFilter, now: number = Date.now()): boolean {
  if (isDefaultRustFilter(f)) return true;
  if (!info) return false;
  if (f.wipedWithinDays > 0 && (info.lastWipe === null || now - info.lastWipe > f.wipedWithinDays * 86_400_000)) return false;
  if (f.wipesWithinDays > 0 && estimateNextWipe(info, now).at - now > f.wipesWithinDays * 86_400_000) return false;
  if (f.wipeCycle !== 'any' && info.wipeCycle !== f.wipeCycle) return false;
  if (f.team !== 'any' && info.teamLimit !== TEAM_SIZE[f.team]) return false;
  if (f.rate !== 'any' && rateBucket(info.gatherRate) !== f.rate) return false;
  if (f.mode !== 'any' && !info.modes.includes(f.mode)) return false;
  if (f.pvp !== 'any' && info.modes.includes('pve') !== (f.pvp === 'pve')) return false;
  if (f.region !== 'any' && info.region !== f.region) return false;
  return true;
}

/** "3 h ago", "2 d ago" – how long ago a server wiped; null when unknown. */
export function wipeAge(lastWipe: number | null, now: number = Date.now()): string | null {
  if (lastWipe === null) return null;
  const minutes = Math.max(0, Math.round((now - lastWipe) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

/** "Solo", "Duo" … "Max 8", "No limit"; null when unknown. */
export function teamLabel(limit: number | null): string | null {
  if (limit === null) return null;
  return ['No limit', 'Solo', 'Duo', 'Trio', 'Quad'][limit] ?? `Max ${limit}`;
}
