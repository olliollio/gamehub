import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ServerListResponse } from '@gamehub/dayz-core';
import { parseSteamServer, type SteamServerEntry } from '../src/steam-list.js';
import { ServerStore } from '../src/store.js';
import { crawlRound, updateModSizes } from '../src/crawler.js';
import { createHttpServer } from '../src/http.js';
import { silentLogger, type RawRule } from '@gamehub/dayz-core';

const entry = (ip: string, players: number, extra: Partial<SteamServerEntry> = {}): SteamServerEntry => ({
  ip,
  queryPort: 27016,
  gamePort: 2302,
  steamId: '1',
  name: `Server ${ip}`,
  map: 'chernarusplus',
  players,
  maxPlayers: 60,
  version: '1.30',
  keywords: ['battleye', 'no3rd', 'lqs2', 'mod', '12:30'],
  secure: true,
  ...extra,
});

describe('parseSteamServer', () => {
  it('maps the Steam fields and rejects foreign apps and bad addresses', () => {
    const raw = { addr: '1.2.3.4:27016', gameport: 2302, appid: 221100, name: 'X', map: 'enoch', players: 5, max_players: 60, version: '1.30', gametype: 'battleye,mod', steamid: '9', secure: true };
    expect(parseSteamServer(raw)).toMatchObject({ ip: '1.2.3.4', queryPort: 27016, gamePort: 2302, keywords: ['battleye', 'mod'] });
    expect(parseSteamServer({ ...raw, appid: 730 })).toBeNull();
    expect(parseSteamServer({ ...raw, addr: 'evil' })).toBeNull();
  });
});

describe('ServerStore', () => {
  it('keeps recently populated servers, drops old ones and persists', () => {
    let now = 1_000_000;
    const dir = mkdtempSync(path.join(tmpdir(), 'store-'));
    const store = new ServerStore(dir, 10_000, () => now);
    store.applySteamList([entry('1.1.1.1', 10), entry('2.2.2.2', 3)]);
    now += 5_000;
    store.applySteamList([entry('1.1.1.1', 12)]);
    expect(store.getPublic('2.2.2.2:2302')).toMatchObject({ players: 0 });
    now += 20_000;
    store.applySteamList([entry('1.1.1.1', 12)]);
    expect(store.getPublic('2.2.2.2:2302')).toBeNull();

    store.recordMods('1.1.1.1:2302', [{ workshopId: '1559212036', name: 'CF' }], false);
    store.save();
    const reloaded = new ServerStore(dir, 10_000, () => now);
    reloaded.load();
    expect(reloaded.getPublic('1.1.1.1:2302')).toMatchObject({ modIds: ['1559212036'], perspective: '1PP', queue: 2, gameTime: '12:30' });
  });

  it('publishes fake-server reasons and required DLCs', () => {
    const store = new ServerStore(mkdtempSync(path.join(tmpdir(), 'store-')), 1e12, () => 1_000_000);
    store.applySteamList([
      entry('1.1.1.1', 58, { name: 'Real Server', keywords: ['battleye', 'privHive', 'isDLC2'] }),
      entry('2.2.2.2', 3, { name: 'EXAMPLE NAME', keywords: ['battleye', 'privHive'] }),
    ]);
    expect(store.getPublic('1.1.1.1:2302')).toMatchObject({ dlcs: ['frostline'] });
    expect(store.getPublic('1.1.1.1:2302')?.suspect).toBeUndefined();
    expect(store.getPublic('2.2.2.2:2302')?.suspect?.[0]).toMatch(/Default server name/);
    store.recordMods('1.1.1.1:2302', [], false, null, Array.from({ length: 58 }, () => 17 * 86_400));
    expect(store.getPublic('1.1.1.1:2302')?.suspect?.[0]).toMatch(/likely bots/);
  });

  it('reads mod sizes for used mods, refreshes old ones and publishes them', async () => {
    let now = 0;
    const dir = mkdtempSync(path.join(tmpdir(), 'store-'));
    const store = new ServerStore(dir, 1e12, () => now);
    store.applySteamList([entry('1.1.1.1', 10)]);
    store.recordMods('1.1.1.1:2302', [{ workshopId: '1559212036', name: 'CF' }, { workshopId: '1564026768', name: 'COT' }], false);
    const asked: string[][] = [];
    const fetchDetails = (async (ids: string[]) => {
      asked.push(ids);
      return { details: new Map(ids.filter((id) => id !== '1564026768').map((id) => [id, { fileSize: 5_000_000, discordInvites: [] } as never])), failed: [] };
    }) as never;
    await updateModSizes(store, { ttlMs: 1000, fetchDetails }, silentLogger);
    expect([...asked[0]!].sort()).toEqual(['1559212036', '1564026768']);
    const body = JSON.parse(store.listResponse().body.toString()) as ServerListResponse;
    expect(body.modSizes).toEqual({ '1559212036': 5_000_000 });
    // Known and fresh: only the unknown one is asked again; later the old one too.
    await updateModSizes(store, { ttlMs: 1000, fetchDetails }, silentLogger);
    expect(asked[1]).toEqual(['1564026768']);
    now += 5000;
    expect(store.modsNeedingSize(1000, 10)).toEqual(['1564026768', '1559212036']);
    store.save();
    const reloaded = new ServerStore(dir, 1e12, () => now);
    reloaded.load();
    expect(reloaded.stats().modSizes).toBe(1);
  });

  it('crawls unknown servers first and backs off after failures', async () => {
    let now = 0;
    const store = new ServerStore(mkdtempSync(path.join(tmpdir(), 'store-')), 1e9, () => now);
    store.applySteamList([entry('1.1.1.1', 50), entry('2.2.2.2', 5), entry('3.3.3.3', 1)]);
    const query = async (ip: string) => {
      if (ip === '3.3.3.3') throw new Error('timeout');
      return ip === '1.1.1.1' ? decodeable() : [];
    };
    const queryInfo = async (ip: string) => {
      if (ip === '2.2.2.2') throw new Error('info lost');
      return { passwordProtected: true } as never;
    };
    const result = await crawlRound(store, { concurrency: 2, ttlMs: 1000, query: query as never, queryInfo: queryInfo as never }, silentLogger);
    expect(result).toEqual({ ok: 2, failed: 1 });
    expect(store.getPublic('1.1.1.1:2302')!.modIds).toEqual(['1559212036']);
    expect(store.getPublic('1.1.1.1:2302')!.passwordProtected).toBe(true);
    // A lost info packet keeps the crawl successful and leaves the flag unknown.
    expect(store.getPublic('2.2.2.2:2302')!.passwordProtected).toBeNull();
    expect(store.dueForCrawl(1000, 10).map((s) => s.ip)).toEqual([]);
    now += 1500;
    expect(store.dueForCrawl(1000, 10).map((s) => s.ip)).toEqual(['1.1.1.1', '2.2.2.2']);
    now += 1000;
    expect(store.dueForCrawl(1000, 10).map((s) => s.ip)).toContain('3.3.3.3');
  });
});

/** Escaped DayZ rules blob with one mod: CF (1559212036). */
function decodeable(): RawRule[] {
  const id = Buffer.alloc(4);
  id.writeUInt32LE(1559212036);
  const raw = Buffer.concat([Buffer.from([2, 0, 0, 0, 1]), Buffer.from([9, 9, 9, 9]), Buffer.from([0x14]), id, Buffer.from([2]), Buffer.from('CF'), Buffer.from([0])]);
  const escaped: number[] = [];
  for (const b of raw) {
    if (b === 0x01) escaped.push(1, 1);
    else if (b === 0x00) escaped.push(1, 2);
    else if (b === 0xff) escaped.push(1, 3);
    else escaped.push(b);
  }
  return [{ key: Buffer.from([1, 4]), value: Buffer.from(escaped) }];
}

describe('HTTP API', () => {
  it('serves the list gzip-compressed with ETag revalidation', async () => {
    const store = new ServerStore(mkdtempSync(path.join(tmpdir(), 'store-')), 1e9);
    store.applySteamList([entry('1.1.1.1', 10)]);
    store.recordMods('1.1.1.1:2302', [{ workshopId: '1559212036', name: 'CF' }], false);
    const server = createHttpServer(store);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/servers`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as ServerListResponse;
      expect(body.servers[0]).toMatchObject({ address: '1.1.1.1:2302', modIds: ['1559212036'] });
      expect(body.modNames).toEqual({ '1559212036': 'CF' });

      const again = await fetch(`http://127.0.0.1:${port}/v1/servers`, { headers: { 'If-None-Match': res.headers.get('etag')! } });
      expect(again.status).toBe(304);

      const raw = await fetch(`http://127.0.0.1:${port}/v1/servers`, { headers: { 'Accept-Encoding': 'gzip' } });
      expect(raw.headers.get('content-encoding')).toBe('gzip');

      expect((await fetch(`http://127.0.0.1:${port}/v1/servers/1.1.1.1:2302`)).status).toBe(200);
      expect((await fetch(`http://127.0.0.1:${port}/v1/servers/9.9.9.9:1`)).status).toBe(404);
      expect((await fetch(`http://127.0.0.1:${port}/v1/servers`, { method: 'POST' })).status).toBe(405);
    } finally {
      server.close();
    }
  });
});

describe('multi-game API', () => {
  it('serves Rust under /v1/games/rust/servers with parsed tags', async () => {
    const { RustStore } = await import('../src/store.js');
    const dayz = new ServerStore(mkdtempSync(path.join(tmpdir(), 'store-')), 1e9);
    const rust = new RustStore(mkdtempSync(path.join(tmpdir(), 'store-')), 1e9, Date.now, 'rust.json');
    rust.applySteamList([entry('5.5.5.5', 300, { gamePort: 28015, queryPort: 28016, name: 'EU 2x Monthly', keywords: ['^m', 'ts3', 'EU', 'born1795712288'] })]);
    const server = createHttpServer({ dayz, rust });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const body = (await (await fetch(`http://127.0.0.1:${port}/v1/games/rust/servers`)).json()) as { game: string; servers: Array<{ rust: { teamLimit: number; wipeCycle: string; gatherRate: number } }> };
      expect(body.game).toBe('rust');
      expect(body.servers[0]!.rust).toMatchObject({ teamLimit: 3, wipeCycle: 'monthly', gatherRate: 2 });
      expect((await fetch(`http://127.0.0.1:${port}/v1/games/rust/servers/5.5.5.5:28015`)).status).toBe(200);
      expect((await fetch(`http://127.0.0.1:${port}/v1/games/arma/servers`)).status).toBe(404);
      expect((await fetch(`http://127.0.0.1:${port}/v1/servers`)).status).toBe(200);
    } finally {
      server.close();
    }
  });
});

describe('7 Days to Die list', () => {
  it('serves /v1/games/7dtd/servers with the settings read from the Steam list', async () => {
    const { SevenDaysStore } = await import('../src/store.js');
    const dayz = new ServerStore(mkdtempSync(path.join(tmpdir(), 'store-')), 1e9);
    const sevenDays = new SevenDaysStore(mkdtempSync(path.join(tmpdir(), 'store-')), 1e9, Date.now, '7dtd.json');
    sevenDays.setRegionLookup(() => 'ru');
    const gametype = 'PAIDAAwAALKvsAMSA6QBB4ACAzQeAgAAIKQBAAADAgQAiwGkAaQBpAEHAAFBAJSkAxIYKoCAAQcFMhSTHA==';
    sevenDays.applySteamList([entry('6.6.6.6', 22, { gamePort: 26900, queryPort: 26900, maxPlayers: 42, version: '01.03.50', name: 'VORTEX', keywords: [gametype] })]);
    const server = createHttpServer({ dayz, '7dtd': sevenDays });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const body = (await (await fetch(`http://127.0.0.1:${port}/v1/games/7dtd/servers`)).json()) as { game: string; servers: Array<{ version: string; region: string; sevenDays: { day: number; killingMode: number; xp: number } }> };
      expect(body.game).toBe('7dtd');
      expect(body.servers[0]).toMatchObject({ version: '3.5', region: 'ru', sevenDays: { day: 148, killingMode: 0, xp: 75 } });
    } finally {
      server.close();
    }
  });
});

describe('Project Zomboid list', () => {
  it('serves public dedicated servers only, with the flags and build from the Steam list', async () => {
    const { PzStore } = await import('../src/store.js');
    const dayz = new ServerStore(mkdtempSync(path.join(tmpdir(), 'store-')), 1e9);
    const pz = new PzStore(mkdtempSync(path.join(tmpdir(), 'store-')), 1e9, Date.now, 'pz.json');
    pz.applySteamList([
      entry('7.7.7.7', 14, { gamePort: 16261, queryPort: 16261, version: '1.0.0.0', name: 'Knox', keywords: [';modded;closed;VERSION:42.13.1'] }),
      entry('8.8.8.8', 2, { gamePort: 16261, queryPort: 16261, version: '1.0.0.0', name: 'Friends', keywords: ['hidden;hosted;vanilla;VERSION:42.13.1'] }),
    ]);
    const server = createHttpServer({ dayz, pz });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const body = (await (await fetch(`http://127.0.0.1:${port}/v1/games/pz/servers`)).json()) as { game: string; servers: Array<Record<string, unknown>> };
      expect(body.game).toBe('pz');
      expect(body.servers).toHaveLength(1);
      expect(body.servers[0]).toMatchObject({ address: '7.7.7.7:16261', version: '42.13.1', pz: { pvp: false, modded: true, whitelist: true, password: null } });
    } finally {
      server.close();
    }
  });
});

describe('Discord links', () => {
  it('publishes only confirmed invites that clearly belong to the server', async () => {
    const now = 0;
    const store = new ServerStore(mkdtempSync(path.join(tmpdir(), 'store-')), 1e12, () => now);
    store.applySteamList([
      entry('1.1.1.1', 10, { name: 'Rearmed EU4 | Solo Duo Trio' }),
      entry('2.2.2.2', 10, { name: 'Clash Vanilla | discord.gg/dayz-clash' }),
      entry('3.3.3.3', 10, { name: 'Random PvE' }),
    ]);
    store.recordMods('1.1.1.1:2302', [{ workshopId: '111', name: 'Rearmed Server Pack' }, { workshopId: '222', name: 'Some Weapons' }], false);
    store.recordMods('3.3.3.3:2302', [{ workshopId: '222', name: 'Some Weapons' }], false);
    const discord: Record<string, string[]> = { '111': ['rearmed'], '222': ['weaponsguy'] };
    const fetchDetails = (async (ids: string[]) => ({ details: new Map(ids.map((id) => [id, { fileSize: 1, discordInvites: discord[id] ?? [] } as never])), failed: [] })) as never;
    await updateModSizes(store, { ttlMs: 1000, fetchDetails }, silentLogger);

    expect(store.discordInvitesDue(10).sort()).toEqual(['dayz-clash', 'rearmed', 'weaponsguy']);
    store.recordDiscordInvite('rearmed', 'Rearmed DayZ', true);
    store.recordDiscordInvite('weaponsguy', "Guy's Mods", true);
    store.recordDiscordInvite('dayz-clash', 'DayZ Clash', true);
    expect(store.discordInvitesDue(10)).toEqual([]);

    expect(store.getPublic('1.1.1.1:2302')!.discord).toEqual({ code: 'rearmed', name: 'Rearmed DayZ' });
    expect(store.getPublic('2.2.2.2:2302')!.discord).toEqual({ code: 'dayz-clash', name: 'DayZ Clash' });
    // The weapon mod's author Discord has nothing to do with "Random PvE".
    expect(store.getPublic('3.3.3.3:2302')!.discord).toBeNull();

    store.recordDiscordInvite('rearmed', null, false);
    expect(store.getPublic('1.1.1.1:2302')!.discord).toBeNull();
  });
});

describe('share page', () => {
  it('shows the server as a link card and escapes its name', async () => {
    const store = new ServerStore(mkdtempSync(path.join(tmpdir(), 'store-')), 1e12, () => 1_000_000);
    store.applySteamList([entry('1.2.3.4', 12, { name: '<b>Best</b> & "Co"', map: 'sakhal' })]);
    const server = createHttpServer(store);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/s/1.2.3.4:2302`);
      const html = await res.text();
      expect(res.headers.get('content-type')).toMatch(/text\/html/);
      expect(res.headers.get('content-security-policy')).toMatch(/default-src 'none'/);
      expect(html).toContain('<meta property="og:title" content="&lt;b&gt;Best&lt;/b&gt; &amp; &quot;Co&quot;">');
      expect(html).toContain('Sakhal · 12/60 players');
      expect(html).toContain('href="gamehub://connect/1.2.3.4:2302"');
      const unknown = await (await fetch(`http://127.0.0.1:${port}/s/9.9.9.9:2302`)).text();
      expect(unknown).toContain('DayZ server 9.9.9.9:2302');
      expect((await fetch(`http://127.0.0.1:${port}/s/evil`)).status).toBe(404);
      // Other games name theirs; the app opens the server in that game.
      const rust = await (await fetch(`http://127.0.0.1:${port}/s/rust/9.9.9.9:28015`)).text();
      expect(rust).toContain('Rust server 9.9.9.9:28015');
      expect(rust).toContain('href="gamehub://connect/rust/9.9.9.9:28015"');
      expect(rust).toContain('GameHub · Rust');
      expect((await fetch(`http://127.0.0.1:${port}/s/7dtd/9.9.9.9:26900`)).status).toBe(200);
      expect((await fetch(`http://127.0.0.1:${port}/s/dayz/9.9.9.9:2302`)).status).toBe(404);
      expect((await fetch(`http://127.0.0.1:${port}/s/minecraft/9.9.9.9:25565`)).status).toBe(404);
    } finally {
      server.close();
    }
  });
});
