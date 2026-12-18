import type { ScumPlaystyle, ScumServerInfo } from './scum.js';

/** Browse filters for SCUM servers (see scum.ts). */
export interface ScumFilter {
  playstyle: ScumPlaystyle | 'any';
  /** 'official' = run by the game's makers, 'community' = everyone else. */
  kind: 'any' | 'official' | 'community';
  /** Region from the server's IP. */
  region: string | 'any';
  /** Game version as shown ("1.3.6.4"). */
  version: string | 'any';
}

export const DEFAULT_SCUM_FILTER: ScumFilter = { playstyle: 'any', kind: 'any', region: 'any', version: 'any' };

export function isDefaultScumFilter(f: ScumFilter): boolean {
  return (Object.keys(DEFAULT_SCUM_FILTER) as Array<keyof ScumFilter>).every((k) => f[k] === DEFAULT_SCUM_FILTER[k]);
}

/** The parts of a list entry the filter looks at. */
export interface ScumFilterTarget {
  info?: ScumServerInfo | null;
  region?: string | null;
  version?: string | null;
}

/** True when a server passes every set filter. Unknown values only pass "any". */
export function matchesScumFilter(s: ScumFilterTarget, f: ScumFilter): boolean {
  if (isDefaultScumFilter(f)) return true;
  if (f.region !== 'any' && s.region !== f.region) return false;
  if (f.version !== 'any' && s.version !== f.version) return false;
  if (f.playstyle !== 'any' && s.info?.playstyle !== f.playstyle) return false;
  if (f.kind !== 'any') {
    if (s.info?.official == null) return false;
    if (s.info.official !== (f.kind === 'official')) return false;
  }
  return true;
}
