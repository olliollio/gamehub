import type { GameId } from '@gamehub/games';
import type { SharedServer } from './share.js';

/**
 * Name, map and players for share pages, from LauncherDB's public lists (all six games). A list is
 * loaded when somebody opens a link of that game and kept in a small form; there is no crawling here.
 */

/** What a share page shows; the last three only for DayZ. */
export interface ListedServer extends SharedServer {
  perspective?: string | null;
  modded?: boolean;
  modCount?: number | null;
}

const FRESH_MS = 2 * 60_000;
/** Up to this age a list is shown at once while a new one loads. */
const USABLE_MS = 15 * 60_000;
/** Discord and others give up on a slow page, so nobody waits longer than this. */
const WAIT_MS = 3_000;
const TIMEOUT_MS = 30_000;

interface Entry {
  servers: Map<string, ListedServer>;
  loadedAt: number;
  triedAt: number;
  loading: Promise<void> | null;
}

export class SharedServers {
  private readonly lists = new Map<GameId, Entry>();

  constructor(
    private readonly baseUrl: string,
    private readonly options: { fetch?: typeof fetch; now?: () => number; waitMs?: number; log?: { warn: (...args: unknown[]) => void } } = {},
  ) {}

  async get(game: GameId, address: string): Promise<ListedServer | null> {
    const now = (this.options.now ?? Date.now)();
    let entry = this.lists.get(game);
    if (!entry) this.lists.set(game, (entry = { servers: new Map(), loadedAt: 0, triedAt: 0, loading: null }));
    if (!entry.loading && now - Math.max(entry.loadedAt, entry.triedAt) >= FRESH_MS) entry.loading = this.load(game, entry, now);
    if (entry.loading && now - entry.loadedAt >= USABLE_MS) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([entry.loading, new Promise((done) => (timer = setTimeout(done, this.options.waitMs ?? WAIT_MS)))]);
      clearTimeout(timer);
    }
    return entry.servers.get(address) ?? null;
  }

  private async load(game: GameId, entry: Entry, now: number): Promise<void> {
    entry.triedAt = now;
    try {
      const res = await (this.options.fetch ?? fetch)(`${this.baseUrl}/v1/servers?game=${game}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { servers?: unknown };
      if (!Array.isArray(body.servers)) throw new Error('unexpected format');
      const servers = new Map<string, ListedServer>();
      for (const s of body.servers as Array<Record<string, unknown>>) {
        if (typeof s?.['address'] !== 'string' || typeof s['name'] !== 'string') continue;
        const row: ListedServer = {
          name: s['name'],
          map: typeof s['map'] === 'string' ? s['map'] : null,
          players: Number(s['players']) || 0,
          maxPlayers: Number(s['maxPlayers']) || 0,
        };
        if (game === 'dayz') {
          row.perspective = typeof s['perspective'] === 'string' ? s['perspective'] : null;
          row.modded = s['modded'] === true;
          row.modCount = Array.isArray(s['modIds']) ? s['modIds'].length : null;
        }
        servers.set(s['address'], row);
      }
      if (!servers.size) throw new Error('the list came back empty');
      entry.servers = servers;
      entry.loadedAt = now;
    } catch (err) {
      this.options.log?.warn(`[share] ${game} list:`, (err as Error).message);
    } finally {
      entry.loading = null;
    }
  }
}
