/*
 * The games GameHub supports, for the games section on the start page and the page of each game
 * (gamehubdb.io/rust/, /de/rust/ …). Their texts are in the language files (games.items, gamePages).
 */
import type { ImageMetadata } from 'astro';
import dayz from './assets/shots/games/dayz.webp';
import dayz2 from './assets/shots/browse-filters.webp';
import rust from './assets/shots/games/rust.webp';
import rust2 from './assets/shots/games/rust-filters.webp';
import sevenDays from './assets/shots/games/7dtd.webp';
import sevenDays2 from './assets/shots/games/7dtd-worlds.webp';
import scum from './assets/shots/games/scum.webp';
import pz from './assets/shots/games/pz.webp';
import ark from './assets/shots/games/ark.webp';

export type GameKey = 'dayz' | 'rust' | '7dtd' | 'scum' | 'pz' | 'asa';

export interface Game {
  key: GameKey;
  /** Folder of the game's page: gamehubdb.io/<slug>/ */
  slug: string;
  name: string;
  /** The name as the big title on its page, one entry per line. */
  lines: string[];
  /** First picture: the server list with details; the second one, if any, shows one more side of it. */
  shots: ImageMetadata[];
}

export const GAMES: Game[] = [
  { key: 'dayz', slug: 'dayz', name: 'DayZ', lines: ['DayZ'], shots: [dayz, dayz2] },
  { key: 'rust', slug: 'rust', name: 'Rust', lines: ['Rust'], shots: [rust, rust2] },
  { key: '7dtd', slug: '7-days-to-die', name: '7 Days to Die', lines: ['7 Days', 'to Die'], shots: [sevenDays, sevenDays2] },
  { key: 'scum', slug: 'scum', name: 'SCUM', lines: ['SCUM'], shots: [scum] },
  { key: 'pz', slug: 'project-zomboid', name: 'Project Zomboid', lines: ['Project', 'Zomboid'], shots: [pz] },
  { key: 'asa', slug: 'ark', name: 'ARK: Survival Ascended', lines: ['ARK:', 'Survival', 'Ascended'], shots: [ark] },
];

/** Not in GameHub yet. */
export const PLANNED = ['Arma 3'];
