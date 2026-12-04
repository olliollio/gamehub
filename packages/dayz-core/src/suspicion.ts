/**
 * Fake-server detection for the server list. Every rule gives a plain reason the player sees on
 * hover, so a flag can be checked instead of trusted blindly. Rules were tuned on the live Steam
 * list of 2026-12-04 (≈2,500 populated servers): official servers are never flagged by name.
 */

export interface SuspectInput {
  /** `ip:gamePort`. */
  address: string;
  ip: string;
  name: string;
  players: number;
  maxPlayers: number;
  keywords: string[];
  /** Reason from the player check ({@link judgePlayers}), when one was made. */
  bots?: string | null;
}

/** Official (Bohemia-run) servers have no private hive. */
export const isOfficial = (keywords: string[]): boolean => keywords.length > 0 && !keywords.includes('privHive');

/** Official names look like `3761 | EUROPE - DE | 1st Person Only`. */
const OFFICIAL_NAME = /^\d{3,5} \| [A-Za-z ]+ - [A-Z]{2}\b/;

/** Names a server keeps when nobody set one: test servers people forgot to hide. */
const DEFAULT_NAMES = new Set(['examplename', 'dayz', 'dayzserver', 'mydayzserver', 'dayzstandaloneserver', 'nitradonetgameserver', 'gameserver', 'myserver', 'servername']);
/** Hosters' default names ("Hosted by GTXGaming.co.uk", "nitrado.net gameserver_name"). */
const DEFAULT_NAME_PATTERNS = [/\[название проекта\]/i, /^nitrado\.net gameserver/i, /^hosted by /i];

/** Letters and digits only, any script, lower case: "[PvE] Name | EU" and "PVE NAME EU" match. */
export const normalizeServerName = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Same, with numbers dropped: "Name #1" and "Name #2" match. */
const withoutNumbers = (name: string): string => normalizeServerName(name).replace(/\p{N}+/gu, '');

/**
 * At least this many servers with one name, spread over at least CLONE_NETWORKS networks, count as
 * copies. Lower values flagged real communities running three servers at different hosts.
 */
const CLONE_MIN = 4;
const CLONE_NETWORKS = 3;
/** At least this many near-identical servers on one machine count as a farm (6 hit a real community). */
const FARM_MIN = 10;

/** Reasons per server address; servers without a reason are left out. */
export function findSuspicious(servers: SuspectInput[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (address: string, reason: string) => {
    const list = out.get(address) ?? [];
    if (!list.includes(reason)) list.push(reason);
    out.set(address, list);
  };

  const byName = new Map<string, SuspectInput[]>();
  const byHost = new Map<string, SuspectInput[]>();
  for (const s of servers) {
    if (s.bots) add(s.address, s.bots);
    if (s.players > s.maxPlayers && s.maxPlayers > 0) add(s.address, `Reports ${s.players} players on ${s.maxPlayers} slots`);
    if (isOfficial(s.keywords)) continue;
    const norm = normalizeServerName(s.name);
    if (DEFAULT_NAMES.has(norm) || DEFAULT_NAME_PATTERNS.some((p) => p.test(s.name))) {
      add(s.address, 'Default server name: most likely a private test server');
      continue;
    }
    if (OFFICIAL_NAME.test(s.name)) add(s.address, 'Named like an official server, but it is a private server');
    if (norm.length >= 6) (byName.get(norm) ?? byName.set(norm, []).get(norm)!).push(s);
    const farmKey = `${s.ip}|${withoutNumbers(s.name)}`;
    (byHost.get(farmKey) ?? byHost.set(farmKey, []).get(farmKey)!).push(s);
  }

  for (const group of byName.values()) {
    // Two networks at least: one host spreading its servers over neighbouring addresses is no copy.
    if (group.length < CLONE_MIN || new Set(group.map((s) => s.ip.split('.').slice(0, 3).join('.'))).size < CLONE_NETWORKS) continue;
    for (const s of group) add(s.address, `Same name as ${group.length - 1} other servers on other networks`);
  }
  for (const group of byHost.values()) {
    if (group.length < FARM_MIN) continue;
    for (const s of group) add(s.address, `One of ${group.length} near-identical servers on the same machine`);
  }
  return out;
}

const DAY = 86_400;

/**
 * Looks at A2S_PLAYER session lengths. Real players come and go and servers restart every few
 * hours, so nobody stays connected for days; bots do. On the live list this flagged 2 of 400
 * servers with 8+ players, both with every "player" online for 17–44 days.
 * `reported` is the player count the server advertises.
 */
export function judgePlayers(reported: number, durations: number[]): string | null {
  if (durations.length >= 8) {
    const long = durations.filter((d) => d > DAY);
    if (long.length / durations.length >= 0.6) {
      const days = Math.floor(Math.max(...long) / DAY);
      return `Most players have been online for ${days >= 2 ? `up to ${days} days` : 'over a day'} without a break: likely bots`;
    }
  }
  // Some hosts send an empty list on purpose, so only a list that has entries is compared.
  if (reported >= 20 && durations.length >= 1 && durations.length < reported / 3) {
    return `Shows ${reported} players, but only ${durations.length} are connected`;
  }
  return null;
}
