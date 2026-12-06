import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SteamServerEntry } from '../src/steam-list.js';
import { PLAYER_REPLACE_AFTER_MS, ServerStore } from '../src/store.js';
import { createHttpServer } from '../src/http.js';
import { isSeedToken, networkOf, parseReports, ReportQuota, type ModReport } from '../src/reports.js';

const entry = (ip: string, extra: Partial<SteamServerEntry> = {}): SteamServerEntry => ({
  ip,
  queryPort: 27016,
  gamePort: 2302,
  steamId: '1',
  name: `Server ${ip}`,
  map: 'chernarusplus',
  players: 10,
  maxPlayers: 60,
  version: '1.30',
  keywords: ['battleye', 'mod'],
  secure: true,
  ...extra,
});

const report = (address: string, ids: string[], extra: Partial<ModReport> = {}): ModReport => ({
  address,
  queryPort: 27016,
  mods: ids.map((id) => ({ workshopId: id, name: `Mod ${id}` })),
  incomplete: false,
  passwordProtected: false,
  playerTimes: null,
  ...extra,
});

const player = (id: string) => ({ id, trusted: false });
const seed = { id: 'seed', trusted: true };

describe('parseReports', () => {
  it('keeps valid entries and counts broken ones', () => {
    const parsed = parseReports({
      reports: [
        { address: '1.2.3.4:2302', queryPort: 27016, mods: [{ workshopId: '1559212036', name: 'CF\u0000\n  x' }], incomplete: false, passwordProtected: true },
        { address: '1.2.3.4:2302', queryPort: 27016, mods: [{ workshopId: 'abc', name: 'x' }] },
        { address: '300.2.3.4:2302', queryPort: 27016, mods: [] },
        { address: '1.2.3.4:2302', queryPort: 0, mods: [] },
        'nonsense',
      ],
    });
    expect(parsed?.invalid).toBe(4);
    expect(parsed?.reports).toEqual([
      { address: '1.2.3.4:2302', queryPort: 27016, mods: [{ workshopId: '1559212036', name: 'CF x' }], incomplete: false, passwordProtected: true, playerTimes: null },
    ]);
  });

  it('leaves out mods players cannot download', () => {
    const mods = ['1', '1', '0', '99999999999999999999', '18446744073709551615'].map((workshopId) => ({ workshopId, name: '' }));
    const parsed = parseReports({ reports: [{ address: '1.2.3.4:2302', queryPort: 27016, mods }] });
    expect(parsed?.reports[0]?.mods.map((m) => m.workshopId)).toEqual(['1', '18446744073709551615']);
  });

  it('refuses whole bodies of the wrong shape or size', () => {
    expect(parseReports(null)).toBeNull();
    expect(parseReports({ reports: 'x' })).toBeNull();
    expect(parseReports({ reports: Array(201).fill({}) })).toBeNull();
    const many = { address: '1.2.3.4:2302', queryPort: 1, mods: Array.from({ length: 301 }, (_, i) => ({ workshopId: String(i + 1), name: '' })) };
    expect(parseReports({ reports: [many] })?.invalid).toBe(1);
  });
});

describe('reporters', () => {
  it('groups addresses by network', () => {
    expect(networkOf('81.2.3.4')).toBe('81.2.3');
    expect(networkOf('::ffff:81.2.3.4')).toBe('81.2.3');
    expect(networkOf('2a01:4f8:abc:1::5')).toBe('2a01:4f8:abc');
    expect(networkOf('2a01::1')).toBe('2a01:0:0');
  });

  it('limits entries per hour', () => {
    let now = 0;
    const quota = new ReportQuota(100, () => now);
    expect(quota.take('a', 60)).toBe(true);
    expect(quota.take('a', 60)).toBe(false);
    expect(quota.take('b', 60)).toBe(true);
    now += 3_600_001;
    expect(quota.take('a', 100)).toBe(true);
  });

  it('checks the seed key', () => {
    const token = 'x'.repeat(32);
    expect(isSeedToken(`Bearer ${token}`, token)).toBe(true);
    expect(isSeedToken(`Bearer ${token}y`, token)).toBe(false);
    expect(isSeedToken(`Bearer ${token}`, null)).toBe(false);
    expect(isSeedToken(undefined, token)).toBe(false);
  });
});

describe('ServerStore.reportMods', () => {
  const setup = () => {
    const clock = { now: 1_000_000_000 };
    const store = new ServerStore(mkdtempSync(path.join(tmpdir(), 'reports-')), 1e12, () => clock.now);
    store.applySteamList([entry('1.1.1.1'), entry('2.2.2.2', { keywords: ['battleye'] })]);
    return { store, clock };
  };

  it('publishes a plausible first list from one player', () => {
    const { store } = setup();
    expect(store.reportMods(report('1.1.1.1:2302', ['10', '11']), player('a'))).toBe('accepted');
    expect(store.getPublic('1.1.1.1:2302')).toMatchObject({ modIds: ['10', '11'], passwordProtected: false, modsCheckedAt: 1_000_000_000 });
  });

  it('rejects unknown servers and wrong query ports', () => {
    const { store } = setup();
    expect(store.reportMods(report('9.9.9.9:2302', ['10']), player('a'))).toBe('unknown');
    expect(store.reportMods(report('1.1.1.1:2302', ['10'], { queryPort: 27017 }), player('a'))).toBe('rejected');
  });

  it('needs a second network for lists that do not fit what Steam says', () => {
    const { store } = setup();
    // Steam does not mark 2.2.2.2 as modded: mods from one player alone are not believed.
    expect(store.reportMods(report('2.2.2.2:2302', ['10']), player('a'))).toBe('pending');
    expect(store.reportMods(report('2.2.2.2:2302', ['10']), player('a'))).toBe('pending');
    expect(store.getPublic('2.2.2.2:2302')?.modIds).toBeNull();
    expect(store.reportMods(report('2.2.2.2:2302', ['10']), player('b'))).toBe('accepted');
    expect(store.getPublic('2.2.2.2:2302')?.modIds).toEqual(['10']);
    // And a vanilla list for a server marked modded is just as unlikely.
    expect(store.reportMods(report('1.1.1.1:2302', []), player('a'))).toBe('pending');
  });

  it('does not let one player overwrite a fresh list, but a confirmed or old one', () => {
    const { store, clock } = setup();
    store.reportMods(report('1.1.1.1:2302', ['10']), seed);
    expect(store.reportMods(report('1.1.1.1:2302', ['66']), player('evil'))).toBe('pending');
    expect(store.getPublic('1.1.1.1:2302')?.modIds).toEqual(['10']);
    // A matching report confirms the list.
    clock.now += 1000;
    expect(store.reportMods(report('1.1.1.1:2302', ['10']), player('a'))).toBe('confirmed');
    expect(store.getPublic('1.1.1.1:2302')?.modsCheckedAt).toBe(clock.now);
    // The server changed its mods: two networks see the same new list.
    expect(store.reportMods(report('1.1.1.1:2302', ['10', '12']), player('a'))).toBe('pending');
    expect(store.reportMods(report('1.1.1.1:2302', ['10', '12']), player('b'))).toBe('accepted');
    expect(store.getPublic('1.1.1.1:2302')?.modIds).toEqual(['10', '12']);
    // Nobody confirmed it for a while: one player may replace it.
    clock.now += PLAYER_REPLACE_AFTER_MS + 1;
    expect(store.reportMods(report('1.1.1.1:2302', ['13']), player('c'))).toBe('accepted');
  });

  it('keeps known password flags and bot checks away from players', () => {
    const { store } = setup();
    store.reportMods(report('1.1.1.1:2302', ['10'], { passwordProtected: false, playerTimes: [5, 5, 5] }), seed);
    store.reportMods(report('1.1.1.1:2302', ['10'], { passwordProtected: true }), player('a'));
    expect(store.getPublic('1.1.1.1:2302')?.passwordProtected).toBe(false);
  });

  it('drops player lists with Workshop items Steam does not know', () => {
    const { store } = setup();
    store.reportMods(report('1.1.1.1:2302', ['10', '99']), player('a'));
    store.recordModDetails(
      new Map([
        ['10', { bytes: 5, discord: [], exists: true }],
        ['99', { bytes: null, discord: [], exists: false }],
      ]),
    );
    expect(store.getPublic('1.1.1.1:2302')?.modIds).toBeNull();
    expect(store.reportMods(report('1.1.1.1:2302', ['10', '99']), player('a'))).toBe('pending');
    // The seed script still decides.
    expect(store.reportMods(report('1.1.1.1:2302', ['10', '99']), seed)).toBe('accepted');
  });
});

describe('POST /v1/servers/mods', () => {
  it('takes reports, trusts the seed key and limits players', async () => {
    const store = new ServerStore(mkdtempSync(path.join(tmpdir(), 'reports-')), 1e12, () => 1_000_000_000);
    store.applySteamList([entry('1.1.1.1'), entry('2.2.2.2', { keywords: ['battleye'] })]);
    const token = 't'.repeat(32);
    const server = createHttpServer(store, { seedToken: token, reportQuota: new ReportQuota(3) });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(`http://127.0.0.1:${port}/v1/servers/mods`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    try {
      const res = await post({ reports: [report('1.1.1.1:2302', ['10']), report('2.2.2.2:2302', ['11']), { address: 'x' }] });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ accepted: 1, pending: 1, invalid: 1 });
      // Quota of 3 entries per hour is used up.
      expect((await post({ reports: [report('1.1.1.1:2302', ['10'])] })).status).toBe(429);
      // The seed script has no quota and is believed.
      const seeded = await post({ reports: [report('2.2.2.2:2302', ['11'])] }, { Authorization: `Bearer ${token}` });
      expect(await seeded.json()).toMatchObject({ accepted: 1 });
      expect(store.getPublic('2.2.2.2:2302')?.modIds).toEqual(['11']);
      expect((await post('nope')).status).toBe(400);
      expect((await fetch(`http://127.0.0.1:${port}/v1/servers/mods`)).status).toBe(405);
      expect((await fetch(`http://127.0.0.1:${port}/v1/servers/mods`, { method: 'POST', body: '{}' })).status).toBe(415);
    } finally {
      server.close();
    }
  });
});
