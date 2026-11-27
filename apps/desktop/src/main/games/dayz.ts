import { GAMES } from '@gamehub/games';
import type { GameHubService } from '../service';
import type { GameAdapter } from './types';

/**
 * DayZ adapter. The DayZ logic itself lives in GameHubService (and @gamehub/dayz-core);
 * this maps it onto the game-independent adapter contract.
 */
export function createDayZAdapter(service: GameHubService): GameAdapter {
  return {
    meta: GAMES.dayz,
    listServers: () => service.listServers(),
    queryServer: (address, queryPort) => service.queryServer(address, queryPort),
    refreshServer: (address, queryPort) => service.refreshServer(address, queryPort),
    join: (request) => service.joinServer(request),
  };
}
