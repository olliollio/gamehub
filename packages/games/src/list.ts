import type { GameId } from './registry.js';
import type { RustServerInfo } from './rust.js';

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
}

export interface GameServerListResponse {
  game: GameId;
  generatedAt: number;
  servers: GameServer[];
}
