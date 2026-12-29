/*
 * What the server list page (ServersPage.astro) shows and filters, the same for all six games: turns the
 * public list's servers into rows. The rules follow the launcher, so both show the same servers:
 * PvE / PvP from DayZ names (apps/desktop/src/renderer/src/lib/pvp-mode.ts), servers that look fake
 * (apps/desktop/src-tauri/src/suspicion.rs) and the names of the maps (lib/maps.ts there).
 */
import type { GameKey } from '../games';
import type { ListedServer } from './server-links';

export type Mode = 'pve' | 'pvp' | 'pvpve';

export interface Row {
  s: ListedServer;
  name: string;
  /** Lower-case text the search looks in. */
  search: string;
  map: string;
  mode: Mode | null;
  /** Null: the list does not say. */
  modded: boolean | null;
  /** Last wipe in milliseconds. */
  wiped: number | null;
  /** Day the world is on. */
  day: number | null;
}

const DAY = 86_400_000;

export const OFFICIAL_MAPS: Record<string, string> = { chernarusplus: 'Chernarus', enoch: 'Livonia', sakhal: 'Sakhal', nasdara: 'Nasdara (Badlands)' };
export const POPULAR_MAPS: Record<string, string> = { deerisle: 'Deer Isle', namalsk: 'Namalsk', banov: 'Banov', bitterroot: 'Bitterroot', esseker: 'Esseker' };
export const REGIONS = ['eu', 'us-east', 'us-west', 'ru', 'asia', 'oce', 'sa', 'af'];

export function toRows(game: GameKey, servers: ListedServer[]): Row[] {
  const shown = game === 'dayz' ? withoutFakes(servers) : servers;
  return shown.map((s) => {
    const name = s.name.trim() || s.address;
    const map = mapName(game, s.map?.trim() ?? '');
    return {
      s,
      name,
      search: `${name} ${map}`.toLowerCase(),
      map,
      mode: modeOf(game, s),
      modded: game === 'rust' ? (s.rust?.modes.includes('modded') ? true : s.rust?.modes.includes('vanilla') ? false : null) : game === 'asa' ? !!s.modIds?.length : (s.modded ?? null),
      wiped: s.rust?.lastWipe ?? dateOf(s.wipeDate),
      day: s.sevenDays?.day ?? s.day ?? null,
    };
  });
}

function mapName(game: GameKey, map: string): string {
  if (game !== 'dayz') return map;
  const id = map.toLowerCase();
  return OFFICIAL_MAPS[id] ?? POPULAR_MAPS[id] ?? map;
}

/** Local midnight of "2026-12-15"; null for a date still ahead (an announced wipe). */
function dateOf(text: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? '');
  if (!m) return null;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  return at <= Date.now() ? at : null;
}

export function modeOf(game: GameKey, s: ListedServer): Mode | null {
  switch (game) {
    case 'dayz':
      return modeInName(s.name);
    case 'rust':
      return s.rust ? (s.rust.modes.includes('pve') ? 'pve' : 'pvp') : null;
    case '7dtd':
      return s.pvpMode ? (s.pvpMode === 'no_killing' ? 'pve' : 'pvp') : null;
    case 'scum':
      return s.playstyle === 'pvp-pve' ? 'pvpve' : s.playstyle === 'pve' || s.playstyle === 'pvp' ? s.playstyle : null;
    case 'pz':
      return typeof s.pvp === 'boolean' ? (s.pvp ? 'pvp' : 'pve') : null;
    case 'asa':
      return typeof s.pve === 'boolean' ? (s.pve ? 'pve' : 'pvp') : null;
  }
}

/** DayZ has no setting for it. A name that says nothing counts as PvP; "No PvP" means PvE. */
function modeInName(name: string): Mode {
  if (/pv\W?p\W?v\W?e|pv\W?e\W?v\W?p/i.test(name)) return 'pvpve';
  const n = name.replace(/(?:^|[^a-z])(?:no|non|kein)[\s_-]*pvp/gi, ' pve');
  const pve = /p\.?v\.?-?e/i.test(n);
  return pve ? (/pvp/i.test(n) ? 'pvpve' : 'pve') : 'pvp';
}

/* ---------- Servers that look fake (DayZ) ---------- */

const DEFAULT_NAMES = ['examplename', 'dayz', 'dayzserver', 'mydayzserver', 'dayzstandaloneserver', 'nitradonetgameserver', 'gameserver', 'myserver', 'servername'];

/** Leaves out what the launcher hides as suspicious: more players than slots, default and copied names, test servers, farms. */
function withoutFakes(servers: ListedServer[]): ListedServer[] {
  const bad = new Set<ListedServer>();
  const byName = new Map<string, ListedServer[]>();
  const byHost = new Map<string, ListedServer[]>();
  const add = (groups: Map<string, ListedServer[]>, key: string, s: ListedServer) => {
    const group = groups.get(key);
    if (group) group.push(s);
    else groups.set(key, [s]);
  };
  const ip = (s: ListedServer) => s.address.split(':')[0]!;

  for (const s of servers) {
    if (s.maxPlayers > 0 && s.players > s.maxPlayers) bad.add(s);
    if (s.official) continue;
    const lower = s.name.toLowerCase();
    const plain = lower.replace(/[^\p{L}\p{N}]/gu, '');
    if (DEFAULT_NAMES.includes(plain) || /^(?:nitrado\.net gameserver|hosted by )/.test(lower) || lower.includes('[название проекта]')) {
      bad.add(s);
      continue;
    }
    if (posesAsOfficial(s) || (s.players < 5 && isTestName(lower))) bad.add(s);
    add(byHost, `${ip(s)} ${plain.replace(/\p{N}/gu, '')}`, s);
    if (plain.length >= 6) add(byName, plain, s);
  }
  for (const group of byName.values()) {
    if (group.length >= 4 && new Set(group.map((s) => ip(s).replace(/\.\d+$/, ''))).size >= 3) group.forEach((s) => bad.add(s));
  }
  for (const group of byHost.values()) if (group.length >= 10) group.forEach((s) => bad.add(s));
  return servers.filter((s) => !bad.has(s));
}

/** "3761 | EUROPE - DE | …" without being an official server. */
function posesAsOfficial(s: ListedServer): boolean {
  const m = /^\d{3,5} \| [A-Za-z ]+ - [A-Z]{2}(?![A-Za-z0-9_])(.*)$/.exec(s.name);
  return !!m && (!!s.modded || !['', '| 1st Person Only'].includes(m[1]!.trim()));
}

/** "test" as a word of its own. Playtests are open to everyone. */
function isTestName(lower: string): boolean {
  let before = '';
  for (const word of lower.split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
    if (before !== 'play' && !word.includes('playtest') && (/^(?:tests?|testing|тест)\d*$/.test(word) || word.includes('testserver'))) return true;
    before = word;
  }
  return false;
}

/* ---------- Filters ---------- */

/** Values of the menus and chips, by the names they have on the page. An empty or missing one is off. */
export interface Filters {
  q: string;
  map?: string;
  view?: string;
  mode?: string;
  mods?: string;
  kind?: string;
  wipe?: string;
  team?: string;
  region?: string;
  populated?: boolean;
  notFull?: boolean;
  noPassword?: boolean;
  fresh?: boolean;
}

export function filterRows(rows: Row[], f: Filters): Row[] {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  const wipedAfter = Date.now() - Number(f.wipe || (f.fresh ? 7 : 0)) * DAY;
  const byWipe = !!f.wipe || !!f.fresh;
  return rows.filter(
    (r) =>
      (!f.populated || r.s.players > 0) &&
      (!f.notFull || r.s.players < r.s.maxPlayers) &&
      (!f.noPassword || !r.s.passwordProtected) &&
      (!f.map || r.map.toLowerCase() === f.map) &&
      (!f.view || r.s.perspective === f.view) &&
      (!f.mode || r.mode === f.mode) &&
      (!f.mods || r.modded === (f.mods === 'modded')) &&
      (!f.kind || !!r.s.official === (f.kind === 'official')) &&
      (!f.team || r.s.rust?.teamLimit === Number(f.team)) &&
      (!f.region || r.s.region === f.region) &&
      (!byWipe || (r.wiped !== null && r.wiped >= wipedAfter)) &&
      (!words.length || r.s.address.startsWith(f.q.trim()) || words.every((w) => r.search.includes(w))),
  );
}

/** What a column sorts by; null goes to the end either way. */
export function sortValue(r: Row, key: string): string | number | null {
  switch (key) {
    case 'name': return r.name.toLowerCase();
    case 'map': return r.map.toLowerCase() || null;
    case 'view': return r.s.perspective ?? null;
    case 'mode': return r.mode;
    case 'wiped': return r.wiped;
    case 'team': return r.s.rust?.teamLimit == null ? null : r.s.rust.teamLimit || 100_000; // 0: no limit
    case 'day': return r.day;
    case 'time': return r.s.gameTime ?? null;
    case 'mods': return r.s.modCount ?? null;
    default: return r.s.players;
  }
}

export function sortRows(rows: Row[], key: string, dir: 1 | -1): Row[] {
  if (key === 'players' && dir === -1) return rows; // the list comes in this order
  return rows
    .map((r) => ({ r, v: sortValue(r, key) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? 0 : a.v === null ? 1 : -1;
      return (typeof a.v === 'string' ? a.v.localeCompare(String(b.v)) : a.v - Number(b.v)) * dir;
    })
    .map((x) => x.r);
}

/** The next restart in milliseconds; an older list is counted on by the interval. */
export function nextRestart(s: ListedServer, now = Date.now()): number | null {
  if (!s.nextRestartAt) return null;
  if (s.nextRestartAt > now) return s.nextRestartAt;
  const every = (s.restartEveryMin ?? 0) * 60_000;
  return every > 0 ? s.nextRestartAt + (Math.floor((now - s.nextRestartAt) / every) + 1) * every : null;
}
