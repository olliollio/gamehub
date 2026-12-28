import type { PublicServer } from '@gamehub/dayz-core';
import { GAMES, type GameId } from '@gamehub/games';
import type { ListedServer } from './shared-servers.js';

/**
 * The page behind a shared server link (`/s/<ip:port>` for DayZ, `/s/<game>/<ip:port>` for the
 * other games). Discord, WhatsApp & co. read its Open Graph tags and show a card with the server's
 * name, map and players; a click opens the page, whose button hands the server to GameHub
 * (`gamehub://connect/<ip:port>`, `gamehub://connect/<game>/<ip:port>`).
 */

const MAP_NAMES: Record<string, string> = {
  chernarusplus: 'Chernarus',
  enoch: 'Livonia',
  sakhal: 'Sakhal',
  nasdara: 'Badlands',
  deerisle: 'Deer Isle',
  namalsk: 'Namalsk',
};

export const mapName = (map: string): string => MAP_NAMES[map.toLowerCase()] ?? (map ? map.charAt(0).toUpperCase() + map.slice(1) : 'Unknown map');

const escape = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Strict CSP: no scripts at all, inline styles only. */
export const SHARE_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** What the page shows of a server of another game (any list row has these). */
export interface SharedServer {
  name: string;
  map?: string | null;
  players: number;
  maxPlayers: number;
}

export function sharePage(address: string, server: PublicServer | SharedServer | null, game: GameId = 'dayz'): string {
  const gameName = GAMES[game].name;
  const dayz = game === 'dayz';
  const name = server?.name.trim() || `${gameName} server ${address}`;
  const dayzServer = dayz ? (server as (Omit<PublicServer, 'modIds'> & Partial<PublicServer> & ListedServer) | null) : null;
  // The full service has the mod list itself, LauncherDB's short form only their number.
  const mods = dayzServer?.modIds?.length ?? dayzServer?.modCount ?? null;
  const facts = dayzServer
    ? [
        mapName(dayzServer.map ?? ''),
        `${dayzServer.players}/${dayzServer.maxPlayers} players`,
        dayzServer.perspective,
        mods === null ? (dayzServer.modded ? 'modded' : null) : mods === 0 ? 'vanilla' : `${mods} mods`,
      ].filter(Boolean)
    : server
      ? [server.map || null, `${server.players}/${server.maxPlayers} players`].filter(Boolean)
      : [];
  const description = `${facts.length ? `${facts.join(' · ')}. ` : ''}${dayz ? 'Join with GameHub: missing mods download by themselves.' : 'Join with GameHub.'}`;
  const link = dayz ? `gamehub://connect/${address}` : `gamehub://connect/${game}/${address}`;
  const e = escape;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(name)} · GameHub</title>
<meta name="description" content="${e(description)}">
<meta name="robots" content="noindex">
<meta property="og:type" content="website">
<meta property="og:site_name" content="GameHub · ${e(dayz ? 'DayZ launcher' : `${gameName} server browser`)}">
<meta property="og:title" content="${e(name)}">
<meta property="og:description" content="${e(description)}">
<meta name="theme-color" content="#b5c45a">
<style>
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0e0f0d; color: #e8e8e3; font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 34rem; padding: 2rem; }
  .brand { color: #b5c45a; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; font-size: .8rem; }
  h1 { font-size: 1.6rem; line-height: 1.25; margin: .4rem 0 .6rem; overflow-wrap: anywhere; }
  .facts { color: #a3a59c; margin: 0 0 1.5rem; }
  .address { font-family: ui-monospace, monospace; color: #a3a59c; font-size: .9rem; }
  .buttons { display: flex; flex-wrap: wrap; gap: .75rem; margin: 1.5rem 0; }
  a.button { display: inline-block; padding: .7rem 1.2rem; border-radius: .5rem; text-decoration: none; font-weight: 600; }
  a.primary { background: #b5c45a; color: #0e0f0d; }
  a.secondary { background: #24261f; color: #e8e8e3; }
  .hint { color: #a3a59c; font-size: .85rem; }
</style>
</head>
<body>
<main>
  <div class="brand">GameHub · ${e(gameName)}</div>
  <h1>${e(name)}</h1>
  ${facts.length ? `<p class="facts">${e(facts.join(' · '))}</p>` : ''}
  <div class="address">${e(address)}</div>
  <div class="buttons">
    <a class="button primary" href="${e(link)}">Open in GameHub</a>
    <a class="button secondary" href="/download/windows">Download GameHub</a>
  </div>
  <p class="hint">No GameHub yet? Download it, then click “Open in GameHub” again. Or join with any launcher using the address above.</p>
</main>
</body>
</html>
`;
}
