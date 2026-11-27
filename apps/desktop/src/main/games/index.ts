import type { GameId } from '@gamehub/games';
import type { GameHubService } from '../service';
import { createDayZAdapter } from './dayz';
import type { GameAdapter } from './types';

export type { GameAdapter } from './types';

/** Games enabled in this build. Rust follows once DayZ is release-ready. */
export function createAdapters(service: GameHubService): Partial<Record<GameId, GameAdapter>> {
  return {
    dayz: createDayZAdapter(service),
  };
}
