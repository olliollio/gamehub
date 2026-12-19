import type { GameId } from './registry.js';
import type { RustServerInfo } from './rust.js';
import type { SevenDaysServerInfo } from './sevendays.js';
import type { ScumServerInfo } from './scum.js';
import type { PzServerInfo } from './pz.js';
import type { ArkServerInfo } from './ark.js';

/**
 * Server list entry for games without client-side mods. DayZ uses its own richer
 * `PublicServer` from @gamehub/dayz-core.
 */
export interface GameServer {
  /** `ip:gamePort` – what Steam's connect URL and the game need. */
  address: string;
  queryPort: number;
  name: string;
  map: string;
  players: number;
  maxPlayers: number;
  version: string;
  /** Unix ms when the server last had players. */
  lastPopulated: number;
  rust?: RustServerInfo;
  /** 7 Days to Die: settings from the Steam list; null when they could not be read. */
  sevenDays?: SevenDaysServerInfo | null;
  /** SCUM: play style, official, password, in-game time; null when the source has none. */
  scum?: ScumServerInfo | null;
  /** Project Zomboid: PvP, mods, whitelist, password; null when the source has none. */
  pz?: PzServerInfo | null;
  /** ARK: Survival Ascended: PvE, official, platforms, mods, day; null when the source has none. */
  ark?: ArkServerInfo | null;
  /** Where the server stands, from its IP (same regions as DayZ's list). */
  region?: string;
}

export interface GameServerListResponse {
  game: GameId;
  generatedAt: number;
  servers: GameServer[];
}
