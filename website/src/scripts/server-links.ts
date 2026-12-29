/*
 * The public server lists, and "Join with GameHub" links, shared by the page for server owners (OwnersPage.astro) and the page
 * behind such a link (JoinPage.astro). ServerCheck.astro and ServersPage.astro use the lists too. The links:
 *
 *   https://www.gamehubdb.io/join/<game's slug>/?server=<ip:port>
 *
 * Owners put these links on their websites and in their Discord for good, so the address and the
 * `server` parameter must keep working.
 */
import type { GameKey } from '../games';

/** The public server lists (no key, any origin allowed, cached for a minute). */
const LIST_URL = 'https://api.gamehubdb.io/v1/servers';

export interface ListedServer {
  address: string;
  name: string;
  players: number;
  maxPlayers: number;
  /** DayZ only: Workshop IDs of its mods, those with a newer version, and when the list was read (milliseconds). */
  modded?: boolean;
  modIds?: string[];
  modsOutdated?: string[];
  modsCheckedAt?: number | null;
  /** The rest is for the server list page (server-list.ts). Which fields a server has depends on the game. */
  map?: string | null;
  version?: string;
  region?: string | null;
  country?: string | null;
  queue?: number;
  passwordProtected?: boolean;
  official?: boolean;
  perspective?: string | null;
  gameTime?: string | null;
  playstyle?: string | null;
  pvp?: boolean;
  pve?: boolean;
  pvpMode?: string | null;
  modCount?: number;
  whitelist?: boolean;
  day?: number | null;
  platforms?: string[];
  clusterId?: string | null;
  wipeDate?: string | null;
  restartEveryMin?: number | null;
  nextRestartAt?: number | null;
  busiestHourUtc?: number | null;
  discord?: { code?: string | null; name?: string | null } | null;
  rust?: { lastWipe: number | null; wipeCycle: string | null; teamLimit: number | null; gatherRate: number | null; modes: string[] };
  sevenDays?: { xp?: number; loot?: number; day?: number; bloodMoonEvery?: number } | null;
}

export interface ServerList {
  /** When the list was made (milliseconds). */
  generatedAt?: number;
  servers: ListedServer[];
  /** DayZ only, by Workshop ID: name, last update (Unix seconds), and `removed` or `hidden` if it is gone. */
  modNames?: Record<string, string>;
  modUpdated?: Record<string, number>;
  modStatus?: Record<string, string>;
}

/** `1.2.3.4:2302` in its plain form, or null. Home network addresses are refused: nobody else can reach them. */
export function parseAddress(text: string | null | undefined): string | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{1,5})$/.exec((text ?? '').trim());
  if (!m) return null;
  const [a, b, c, d, port] = m.slice(1).map(Number) as [number, number, number, number, number];
  if ([a, b, c, d].some((n) => n > 255) || port < 1 || port > 65535) return null;
  const local = a === 0 || a === 10 || a === 127 || a >= 224 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  return local ? null : `${a}.${b}.${c}.${d}:${port}`;
}

/** Opens the server in the launcher. DayZ links name no game (see link_address in the app's lib.rs). */
export const appLink = (game: GameKey, address: string) =>
  game === 'dayz' ? `gamehub://connect/${address}` : `gamehub://connect/${game}/${address}`;

const lists = new Map<GameKey, Promise<ServerList>>();

/** The list of a game, servers with most players first. Loaded once per visit; a failed try is not kept. */
export function loadList(game: GameKey): Promise<ServerList> {
  let list = lists.get(game);
  if (!list) {
    list = fetch(`${LIST_URL}?game=${game}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<ServerList>;
      })
      .then((l) => {
        l.servers.sort((a, b) => b.players - a.players);
        return l;
      });
    list.catch(() => lists.delete(game));
    lists.set(game, list);
  }
  return list;
}

export const loadServers = (game: GameKey): Promise<ListedServer[]> => loadList(game).then((l) => l.servers);

/** The servers whose name has every typed word, or whose address starts with it. */
export function findServers(servers: ListedServer[], query: string): ListedServer[] {
  const words = query.toLowerCase().split(/\s+/);
  return servers.filter((s) => {
    const name = s.name.toLowerCase();
    return s.address.startsWith(query) || words.every((w) => name.includes(w));
  });
}

/** Copies a text and shows `done` on the button for a moment. */
export async function copyWith(button: HTMLElement, text: string, done: string) {
  const label = button.dataset.label ?? (button.dataset.label = button.textContent ?? '');
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    return; // not allowed: the text is on the page and can be selected
  }
  button.textContent = done;
  setTimeout(() => (button.textContent = label), 1600);
}
