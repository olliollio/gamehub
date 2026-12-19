import { arkCrossplay, type ArkServerInfo } from './ark.js';

/** Browse filters for ARK: Survival Ascended servers (see ark.ts). */
export interface ArkFilter {
  mode: 'any' | 'pve' | 'pvp';
  /** 'official' = run by the game's makers, 'community' = everyone else. */
  kind: 'any' | 'official' | 'community';
  /** 'vanilla' = no mods, 'modded' = CurseForge mods. */
  mods: 'any' | 'vanilla' | 'modded';
  /** 'pc' = PC players only, 'crossplay' = consoles or the Xbox app too. */
  platform: 'any' | 'pc' | 'crossplay';
  /** Map name as the list has it ("The Island"). */
  map: string | 'any';
  /** Region from the server's IP. */
  region: string | 'any';
  /** Game version ("103.5"). */
  version: string | 'any';
}

export const DEFAULT_ARK_FILTER: ArkFilter = { mode: 'any', kind: 'any', mods: 'any', platform: 'any', map: 'any', region: 'any', version: 'any' };

export function isDefaultArkFilter(f: ArkFilter): boolean {
  return (Object.keys(DEFAULT_ARK_FILTER) as Array<keyof ArkFilter>).every((k) => f[k] === DEFAULT_ARK_FILTER[k]);
}

/** The parts of a list entry the filter looks at. */
export interface ArkFilterTarget {
  info?: ArkServerInfo | null;
  map?: string | null;
  region?: string | null;
  version?: string | null;
}

/** True when a server passes every set filter. Unknown values only pass "any". */
export function matchesArkFilter(s: ArkFilterTarget, f: ArkFilter): boolean {
  if (isDefaultArkFilter(f)) return true;
  if (f.map !== 'any' && s.map !== f.map) return false;
  if (f.region !== 'any' && s.region !== f.region) return false;
  if (f.version !== 'any' && s.version !== f.version) return false;
  const info = s.info;
  if (f.mode !== 'any' && (info?.pve == null || info.pve !== (f.mode === 'pve'))) return false;
  if (f.kind !== 'any' && (info?.official == null || info.official !== (f.kind === 'official'))) return false;
  if (f.mods !== 'any' && (!info || info.modCount > 0 !== (f.mods === 'modded'))) return false;
  if (f.platform !== 'any' && (!info || arkCrossplay(info.platforms) !== (f.platform === 'crossplay'))) return false;
  return true;
}
