import { GAMES, parseRustTags } from '@gamehub/games';
import { queryInfo, type ServerInfo } from '@gamehub/dayz-core';
import type { BrowseServer, Result, ServerDetails } from '../../shared/ipc';
import { isPublicIpv4 } from '../server-list-schema';
import { GameServerListClient, apiBaseUrl, toGameBrowseList } from '../server-list';
import type { GameAdapter } from './types';

/** Rust's default ports: game 28015, Steam query usually game port + 1 (older servers: 28016 fixed). */
const DEFAULT_GAME_PORT = 28015;

export interface RustDeps {
  /** Opens a URL with the system (Steam handles steam://). */
  openExternal(url: string): Promise<void>;
  /** Lets the ping sweep and refreshes work on this list. */
  rememberList(list: import('../../shared/ipc').BrowseList): void;
  query?: (host: string, queryPort: number, timeoutMs: number) => Promise<ServerInfo>;
  logger: { warn(...a: unknown[]): void };
}

function parseRustAddress(address: string): { host: string; port: number } | null {
  const m = address.trim().match(/^((?:\d{1,3}\.){3}\d{1,3})(?::(\d{1,5}))?$/);
  if (!m) return null;
  const port = m[2] ? Number(m[2]) : DEFAULT_GAME_PORT;
  return port >= 1 && port <= 65535 ? { host: m[1]!, port } : null;
}

/**
 * Rust: no client mods (the game downloads server content itself), filters come from the
 * Steam tags, and joining hands `steam://connect/<ip>:<port>` to Steam, which starts Rust
 * and connects (or offers to install it).
 */
export function createRustAdapter(deps: RustDeps): GameAdapter {
  const list = new GameServerListClient('rust');
  const query = deps.query ?? ((host, queryPort, timeoutMs) => queryInfo(host, queryPort, { timeoutMs }));
  const queryPorts = (port: number, given?: number) => [...new Set([given, port + 1, 28016, port].filter((p): p is number => !!p && p <= 65535))];

  async function info(host: string, port: number, queryPort?: number): Promise<{ info: ServerInfo; queryPort: number; ms: number } | null> {
    for (const qp of queryPorts(port, queryPort)) {
      const started = Date.now();
      try {
        return { info: await query(host, qp, 3000), queryPort: qp, ms: Date.now() - started };
      } catch {
        // try the next likely query port
      }
    }
    return null;
  }

  return {
    meta: GAMES.rust,

    async listServers() {
      if (!apiBaseUrl()) return { ok: false, error: 'The server browser is not available in this test version yet.' };
      try {
        const value = toGameBrowseList(await list.fetch());
        deps.rememberList(value);
        return { ok: true, value };
      } catch (err) {
        deps.logger.warn('[Rust] server list', (err as Error).message);
        return { ok: false, error: 'The Rust server list could not be loaded. Check your internet connection and try again.' };
      }
    },

    async queryServer(address, queryPort): Promise<Result<ServerDetails>> {
      const parsed = parseRustAddress(address);
      if (!parsed) return { ok: false, error: 'Enter a server address like 1.2.3.4:28015.' };
      const answer = await info(parsed.host, parsed.port, queryPort);
      if (!answer) return { ok: false, error: 'The server did not answer. It may be offline, or its query port is blocked.' };
      const rust = parseRustTags(answer.info.keywords, answer.info.name);
      return {
        ok: true,
        value: {
          host: parsed.host,
          port: parsed.port,
          queryPort: answer.queryPort,
          name: answer.info.name,
          map: answer.info.map,
          players: answer.info.players,
          maxPlayers: answer.info.maxPlayers,
          queue: rust.queue || null,
          version: answer.info.version,
          passwordProtected: answer.info.passwordProtected,
          battlEye: false,
          perspective: null,
          gameTime: null,
          mods: [],
          modListIncomplete: false,
          pingMs: answer.ms,
          rust,
        },
      };
    },

    async refreshServer(address, queryPort): Promise<Result<BrowseServer>> {
      const parsed = parseRustAddress(address);
      if (!parsed) return { ok: false, error: 'Invalid server address.' };
      const answer = await info(parsed.host, parsed.port, queryPort);
      if (!answer) return { ok: false, error: 'The server did not answer.' };
      const rust = parseRustTags(answer.info.keywords, answer.info.name);
      return {
        ok: true,
        value: {
          address: `${parsed.host}:${parsed.port}`,
          host: parsed.host,
          port: parsed.port,
          queryPort: answer.queryPort,
          name: answer.info.name,
          map: answer.info.map,
          players: answer.info.players,
          maxPlayers: answer.info.maxPlayers,
          queue: rust.queue || null,
          perspective: null,
          gameTime: null,
          version: answer.info.version,
          modded: rust.modes.includes('modded'),
          modCount: null,
          missingMods: null,
          modIds: null,
          passwordProtected: answer.info.passwordProtected,
          rust,
        },
      };
    },

    async join(request) {
      const parsed = parseRustAddress(`${request.host}:${request.port}`);
      // Only public servers go to Steam; the URL is built from validated parts.
      if (!parsed || !isPublicIpv4(parsed.host)) return { ok: false, error: 'This server address cannot be joined.' };
      try {
        await deps.openExternal(`steam://connect/${parsed.host}:${parsed.port}`);
        return { ok: true, value: { launchedMods: 0 } };
      } catch (err) {
        deps.logger.warn('[Rust] join', (err as Error).message);
        return { ok: false, error: 'Steam could not be started. Is Steam installed?' };
      }
    },
  };
}
