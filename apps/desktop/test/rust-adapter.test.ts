import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { isPackaged: false }, shell: { openExternal: async () => {} } }));

const { createRustAdapter } = await import('../src/main/games/rust');
const { parseGameServerList } = await import('../src/main/server-list-schema');
const { enabledGames } = await import('../src/main/games/index');

const LIST = {
  game: 'rust',
  generatedAt: 1,
  servers: [
    {
      address: '8.8.4.4:28015',
      queryPort: 28016,
      name: 'Rusty 2x Duo',
      map: 'Procedural Map',
      players: 120,
      maxPlayers: 200,
      version: '2636',
      lastPopulated: 1,
      rust: { lastWipe: 1_700_000_000_000, wipeCycle: 'weekly', teamLimit: 2, gatherRate: 2, modes: ['vanilla', 'bogus'], region: 'EU', queue: 3 },
    },
    { address: '10.0.0.1:28015', queryPort: 28016, name: 'LAN', map: 'x', players: 1, maxPlayers: 2, version: '1', lastPopulated: 1 },
    { address: 'nonsense', name: 'broken' },
  ],
};

describe('parseGameServerList', () => {
  it('keeps valid public servers and cleans the Rust info', () => {
    const parsed = parseGameServerList(LIST);
    expect(parsed.servers).toHaveLength(1);
    expect(parsed.servers[0]!.rust).toMatchObject({ teamLimit: 2, modes: ['vanilla'], region: 'EU' });
    expect(() => parseGameServerList({ game: 'quake', servers: [] })).toThrow();
  });
});

describe('Rust adapter', () => {
  let base = '';
  const server = createServer((req, res) => {
    if (req.url === '/v1/games/rust/servers') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(LIST));
    }
    res.writeHead(404).end();
  });
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env['GAMEHUB_API_URL'] = base;
  });
  afterAll(() => {
    server.close();
    delete process.env['GAMEHUB_API_URL'];
  });

  const make = (over: Partial<Parameters<typeof createRustAdapter>[0]> = {}) => {
    const opened: string[] = [];
    const remembered: unknown[] = [];
    const adapter = createRustAdapter({
      openExternal: async (url) => void opened.push(url),
      rememberList: (l) => void remembered.push(l),
      logger: { warn: () => {} },
      query: async (_host, queryPort) => {
        if (queryPort !== 28016) throw new Error('timeout');
        return { name: 'Rusty 2x Duo', map: 'Procedural Map', players: 100, maxPlayers: 200, version: '2636', passwordProtected: false, keywords: ['^w', 'ts2', 'EU', 'born1700000000'] } as never;
      },
      ...over,
    });
    return { adapter, opened, remembered };
  };

  it('lists Rust servers as browse rows and hands them to the ping sweep', async () => {
    const { adapter, remembered } = make();
    const result = await adapter.listServers();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.servers[0]).toMatchObject({ host: '8.8.4.4', port: 28015, queue: 3, modIds: null, rust: { gatherRate: 2 } });
    expect(remembered).toHaveLength(1);
  });

  it('queries details on the likely query port and reads the tags', async () => {
    const { adapter } = make();
    const result = await adapter.queryServer('8.8.4.4:28015');
    expect(result).toMatchObject({ ok: true, value: { queryPort: 28016, mods: [], rust: { wipeCycle: 'weekly', teamLimit: 2, region: 'EU', lastWipe: 1_700_000_000_000 } } });
  });

  it('joins through steam://connect and refuses private addresses', async () => {
    const { adapter, opened } = make();
    expect(await adapter.join({ host: '8.8.4.4', port: 28015, modIds: [] })).toEqual({ ok: true, value: { launchedMods: 0 } });
    expect(opened).toEqual(['steam://connect/8.8.4.4:28015']);
    expect((await adapter.join({ host: '192.168.1.5', port: 28015, modIds: [] })).ok).toBe(false);
    expect((await adapter.join({ host: 'evil.com/../x', port: 28015, modIds: [] })).ok).toBe(false);
    expect(opened).toHaveLength(1);
  });
});

describe('enabledGames', () => {
  it('keeps release builds on DayZ only', () => {
    expect(enabledGames({ GAMEHUB_GAMES: 'dayz,rust' }, true)).toEqual(['dayz']);
    expect(enabledGames({ GAMEHUB_GAMES: 'dayz,rust' }, false)).toEqual(['dayz', 'rust']);
    expect(enabledGames({}, false)).toEqual(['dayz']);
  });
});
