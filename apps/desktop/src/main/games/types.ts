import type { GameMeta } from '@gamehub/games';
import type { BrowseList, BrowseServer, JoinRequest, Result, ServerDetails } from '../../shared/ipc';

/**
 * Everything GameHub needs to support one game. A new game (e.g. Rust) gets its own
 * adapter next to dayz.ts and an entry in createAdapters(); the UI and IPC stay generic.
 *
 * - DayZ: mod lists from the server, Workshop downloads, own launcher (DayZ_BE.exe).
 * - Rust (planned): no client mods, filters from Steam tags, join via steam://connect.
 */
export interface GameAdapter {
  meta: GameMeta;
  /** Browse list from the GameHub server-list service, enriched with local state. */
  listServers(): Promise<Result<BrowseList>>;
  /** Full details for the server panel (live query). */
  queryServer(address: string, queryPort?: number): Promise<Result<ServerDetails>>;
  /** Re-query one list entry. */
  refreshServer(address: string, queryPort: number): Promise<Result<BrowseServer>>;
  /** Prepare (mods etc.) and start the game connected to the server. */
  join(request: JoinRequest): Promise<Result<{ launchedMods: number }>>;
}
