import { app, shell } from 'electron';
import type { GameId } from '@gamehub/games';
import type { GameHubService } from '../service';
import { createDayZAdapter } from './dayz';
import { createRustAdapter } from './rust';
import type { GameAdapter } from './types';

export type { GameAdapter } from './types';

/**
 * Rust is prepared but not part of release builds yet. In development it is switched on with
 * GAMEHUB_GAMES=dayz,rust (the server list service needs GAMES=dayz,rust as well).
 */
export function enabledGames(env: NodeJS.ProcessEnv = process.env, packaged = app.isPackaged): GameId[] {
  const wanted = packaged ? ['dayz'] : (env['GAMEHUB_GAMES'] ?? 'dayz').split(',').map((g) => g.trim());
  return (['dayz', 'rust'] as const).filter((g) => g === 'dayz' || wanted.includes(g));
}

export function createAdapters(service: GameHubService, logger: { warn(...a: unknown[]): void } = console): Partial<Record<GameId, GameAdapter>> {
  const games = enabledGames();
  return {
    dayz: createDayZAdapter(service),
    ...(games.includes('rust')
      ? {
          rust: createRustAdapter({
            openExternal: (url) => shell.openExternal(url),
            rememberList: (list) => service.rememberBrowse(list),
            logger,
          }),
        }
      : {}),
  };
}
