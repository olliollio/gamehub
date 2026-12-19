/** Games GameHub supports. Each one gets an adapter in the desktop app and a list in the API. */
export type GameId = 'dayz' | 'rust' | '7dtd' | 'scum' | 'pz' | 'asa';

export interface GameMeta {
  id: GameId;
  name: string;
  /** Steam app id of the game client. */
  steamAppId: number;
  /** Mods are downloaded by GameHub before joining (DayZ) – otherwise the game handles content itself (Rust). */
  clientMods: boolean;
}

export const GAMES: Record<GameId, GameMeta> = {
  dayz: { id: 'dayz', name: 'DayZ', steamAppId: 221100, clientMods: true },
  rust: { id: 'rust', name: 'Rust', steamAppId: 252490, clientMods: false },
  '7dtd': { id: '7dtd', name: '7 Days to Die', steamAppId: 251570, clientMods: false },
  scum: { id: 'scum', name: 'SCUM', steamAppId: 513710, clientMods: false },
  pz: { id: 'pz', name: 'Project Zomboid', steamAppId: 108600, clientMods: false },
  asa: { id: 'asa', name: 'ARK: Survival Ascended', steamAppId: 2399830, clientMods: false },
};

export const GAME_IDS = Object.keys(GAMES) as GameId[];

export function isGameId(value: unknown): value is GameId {
  return typeof value === 'string' && value in GAMES;
}
