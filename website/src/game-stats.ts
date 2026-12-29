/* The numbers of the statistics pages, counted once a day by scripts/game-stats.mjs (see there). */
import type { GameKey } from './games';
import stats from './data/stats/game-stats.json';
import history from './data/stats/game-history.json';

/** A group of servers: its key, how many servers, and their usual players averaged over the day. */
export type Group = [key: string, servers: number, players: number];

export interface GameStats {
  generatedAt: number;
  /** `hours`: usual players for each two hours of the day, UTC. */
  players: { peak: number; average: number; hours: number[] };
  servers: { all: number; played: number };
  regions: Group[];
  countries: Group[];
  /** Null for games with random worlds or no map in the list. */
  maps: { count: number; rows: Group[] } | null;
  /** `known`: servers that say anything about it. */
  panels: Record<string, { known: number; rows: Group[] }>;
  top: { name: string; address: string; country: string | null; average: number; busiest: number }[];
}

export const GAME_STATS = stats as unknown as Record<GameKey, GameStats>;

/** Date and [peak, average, servers, servers people play on], oldest first. */
export type Day = [date: string, numbers: [number, number, number, number]];
export const daysOf = (game: GameKey): Day[] =>
  (Object.entries((history as unknown as Record<string, Record<string, Day[1]>>)[game] ?? {}) as Day[]).sort((a, b) => a[0].localeCompare(b[0]));
