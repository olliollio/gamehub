/*
 * Every page of the site, once, without the language: [...path].astro builds them in all languages,
 * sitemap.xml and llms.txt list them. A page added here is built and found by search engines.
 */
import { GAMES, type GameKey } from './games';
import changelog from './data/changelog/releases.json';
import statsData from './data/stats/stats.json';
import { UPDATED } from './privacy';
import { GAME_STATS } from './game-stats';

export interface SitePage {
  /** Address after the language, as in pathOf(): `rust/`, empty for the start page. */
  path: string;
  kind: 'start' | 'game' | 'servers' | 'owners' | 'claim' | 'stats' | 'gameStats' | 'modStats' | 'changelog' | 'privacy' | 'join';
  game: GameKey | null;
  /** Preview picture for shared links, public/og/<image>.jpg (1200 x 630). */
  image: string;
  /** False: kept out of search engines and the sitemap. */
  listed: boolean;
  /** Only for pages whose content has a real date of its own. */
  updated?: Date;
}

export const PAGES: SitePage[] = [
  { path: '', kind: 'start', game: null, image: 'start', listed: true },
  ...GAMES.map((g): SitePage => ({ path: `${g.slug}/`, kind: 'game', game: g.key, image: g.slug, listed: true })),
  // Shared links show the game's own picture.
  ...GAMES.map((g): SitePage => ({ path: `servers/${g.slug}/`, kind: 'servers', game: g.key, image: g.slug, listed: true })),
  { path: 'stats/', kind: 'stats', game: null, image: 'stats', listed: true, updated: new Date(Math.max(...GAMES.map((g) => GAME_STATS[g.key].generatedAt))) },
  ...GAMES.map((g): SitePage => ({ path: `stats/${g.slug}/`, kind: 'gameStats', game: g.key, image: g.slug, listed: true, updated: new Date(GAME_STATS[g.key].generatedAt) })),
  { path: 'stats/dayz/mods/', kind: 'modStats', game: null, image: 'stats-dayz', listed: true, updated: new Date(statsData.generatedAt) },
  { path: 'server-owners/', kind: 'owners', game: null, image: 'server-owners', listed: true },
  { path: 'my-servers/', kind: 'claim', game: null, image: 'server-owners', listed: true },
  { path: 'changelog/', kind: 'changelog', game: null, image: 'changelog', listed: true, updated: new Date(changelog[0]!.date ?? Date.now()) },
  { path: 'privacy/', kind: 'privacy', game: null, image: 'start', listed: true, updated: new Date(UPDATED) },
  ...GAMES.map((g): SitePage => ({ path: `join/${g.slug}/`, kind: 'join', game: g.key, image: g.slug, listed: false })),
];

/**
 * Address of the privacy notice. Links to it (footer, sign-in on My servers) show by themselves as soon
 * as PAGES has a page at this address, and not before, so there is never a dead link.
 */
export const PRIVACY_PATH = 'privacy/';
export const HAS_PRIVACY = PAGES.some((p) => p.path === PRIVACY_PATH);
