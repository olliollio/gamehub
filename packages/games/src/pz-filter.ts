import type { PzServerInfo } from './pz.js';

/** Browse filters for Project Zomboid servers (see pz.ts). */
export interface PzFilter {
  mode: 'any' | 'pve' | 'pvp';
  mods: 'any' | 'vanilla' | 'modded';
  /** 'open' = no whitelist, so anyone can join. */
  access: 'any' | 'open';
  /** Region from the server's IP. */
  region: string | 'any';
  /** Build as shown ("42.13.1"): the game only joins servers on its own build. */
  version: string | 'any';
}

export const DEFAULT_PZ_FILTER: PzFilter = { mode: 'any', mods: 'any', access: 'any', region: 'any', version: 'any' };

export function isDefaultPzFilter(f: PzFilter): boolean {
  return (Object.keys(DEFAULT_PZ_FILTER) as Array<keyof PzFilter>).every((k) => f[k] === DEFAULT_PZ_FILTER[k]);
}

/** The parts of a list entry the filter looks at. */
export interface PzFilterTarget {
  info?: PzServerInfo | null;
  region?: string | null;
  version?: string | null;
}

/** True when a server passes every set filter. Unknown values only pass "any". */
export function matchesPzFilter(s: PzFilterTarget, f: PzFilter): boolean {
  if (isDefaultPzFilter(f)) return true;
  if (f.region !== 'any' && s.region !== f.region) return false;
  if (f.version !== 'any' && s.version !== f.version) return false;
  if (f.mode !== 'any' && (s.info?.pvp == null || s.info.pvp !== (f.mode === 'pvp'))) return false;
  if (f.mods !== 'any' && (s.info?.modded == null || s.info.modded !== (f.mods === 'modded'))) return false;
  if (f.access === 'open' && s.info?.whitelist !== false) return false;
  return true;
}
