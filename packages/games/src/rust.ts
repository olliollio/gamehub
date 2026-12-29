/**
 * Rust publishes its server settings as compact Steam tags (A2S keywords / Steam
 * `gametype`), e.g. `mp1000,cp981,qp12,v2636,^m,^v,EU,born1795712288,gmvanilla,ts16,^o^z`.
 *
 * Meanings below were checked against the live Steam list (Nov 2026): the `^x` codes were
 * correlated with server names (e.g. 97 % of servers with "biweekly" in the name carry ^b)
 * and Facepunch's official servers. Checked again in Dec 2026 against LauncherDB's written-out
 * tags for 4,400 servers (86 % overlap or more per code) and Facepunch's tag list
 * (wiki.facepunch.com/rust/server-browser-tags; `^u` is from there, no server used it). Codes we
 * could not pin down are ignored.
 */

export type WipeCycle = 'weekly' | 'biweekly' | 'monthly';
export type RustMode =
  | 'vanilla'
  | 'pve'
  | 'hardcore'
  | 'softcore'
  | 'primitive'
  | 'roleplay'
  | 'creative'
  | 'minigame'
  | 'training'
  | 'battlefield'
  | 'broyale'
  | 'builds'
  | 'modded'
  | 'premium'
  /** Every player needs TPM 2.0 and Secure Boot (`server.useServerWideRequiredSystemConfig`). */
  | 'secure';

export interface RustServerInfo {
  /** Unix ms of the last map wipe (`born` tag). */
  lastWipe: number | null;
  wipeCycle: WipeCycle | null;
  /** Unix ms of the next wipe LauncherDB expects from the server's past wipes; null or missing when it is not sure. */
  nextWipe?: number | null;
  /** Max team size (`ts` tag); 0 = no limit. */
  teamLimit: number | null;
  /** Gather rate read from the server name ("2x", "x10"); 1 for servers tagged vanilla without a rate. */
  gatherRate: number | null;
  modes: RustMode[];
  /** Region tag such as EU, NA, EA, OC, SA, AF, WA. */
  region: string | null;
  /** Players in the queue (`qp` tag). */
  queue: number;
  /** The map, from the server's A2S rules: only in the app's live details, never in the list. */
  world?: RustWorld;
  /** The server's own description (A2S rules `description_00` …): only in live details. */
  description?: string | null;
  /** The server's website (A2S rules `url`): only in live details. */
  website?: string | null;
}

/** A Rust server's map (A2S rules `world.seed`, `world.size`, `world.levelurl`, `map_image_url`). */
export interface RustWorld {
  seed: number | null;
  /** Edge length in metres. */
  size: number | null;
  /** Loaded from a .map file: size + seed say nothing about how it looks. */
  custom: boolean;
  /** Picture of the map the server links itself (https). */
  imageUrl: string | null;
}

/** Preview of a procedural map from RustMaps.com, through the GameHub service. */
export type RustMapPreview =
  | { state: 'ready'; imageUrl: string; thumbnailUrl: string | null; pageUrl: string | null }
  | { state: 'generating' }
  | { state: 'unavailable' };

const CARET: Record<string, WipeCycle | RustMode> = {
  m: 'monthly',
  b: 'biweekly',
  w: 'weekly',
  v: 'vanilla',
  p: 'pve',
  h: 'hardcore',
  s: 'softcore',
  r: 'roleplay',
  c: 'creative',
  k: 'builds',
  e: 'minigame',
  d: 'training',
  i: 'battlefield',
  j: 'broyale',
  u: 'primitive',
  z: 'modded',
  q: 'premium',
};

const REGIONS = new Set(['EU', 'NA', 'SA', 'EA', 'WA', 'OC', 'AF']);
const CYCLES = new Set<string>(['weekly', 'biweekly', 'monthly']);

/** Reads a gather rate like "2x", "x10", "1.5x" from a server name. */
export function parseGatherRate(name: string): number | null {
  const m = name.match(/(?:^|[^\w.])(\d{1,4}(?:\.\d)?)\s*x(?![a-z])|(?:^|\W)x\s?(\d{1,4})(?!\d)/i);
  const value = Number(m?.[1] ?? m?.[2]);
  return Number.isFinite(value) && value > 0 && value <= 10_000 ? value : null;
}

export function parseRustTags(keywords: string[] | string, name = ''): RustServerInfo {
  const tags = Array.isArray(keywords) ? keywords : keywords.split(',');
  const info: RustServerInfo = { lastWipe: null, wipeCycle: null, teamLimit: null, gatherRate: null, modes: [], region: null, queue: 0 };
  const modes = new Set<RustMode>();
  for (const raw of tags) {
    const tag = raw.trim();
    if (!tag) continue;
    if (tag.startsWith('^')) {
      for (const code of tag.match(/\^([a-z])/g) ?? []) {
        const meaning = CARET[code[1]!];
        if (!meaning) continue;
        if (CYCLES.has(meaning)) info.wipeCycle = meaning as WipeCycle;
        else modes.add(meaning as RustMode);
      }
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = tag.match(/^born(\d{9,11})$/))) info.lastWipe = Number(m[1]) * 1000;
    else if ((m = tag.match(/^ts(\d{1,4})$/))) info.teamLimit = Number(m[1]);
    else if ((m = tag.match(/^qp(\d+)$/))) info.queue = Number(m[1]);
    else if (REGIONS.has(tag)) info.region = tag;
    else if (tag === 'modded') modes.add('modded');
    else if (tag === 'gmsoftcore') modes.add('softcore');
    else if (tag === 'gmhardcore') modes.add('hardcore');
    else if (tag === 'gmprimitive') modes.add('primitive');
    // sc = required system config, two switches added up: 1 = every player, 2 = chosen players.
    else if (tag === 'sc3' || tag === 'sc1') modes.add('secure');
  }
  info.modes = [...modes];
  info.gatherRate = parseGatherRate(name) ?? (modes.has('vanilla') ? 1 : null);
  return info;
}
