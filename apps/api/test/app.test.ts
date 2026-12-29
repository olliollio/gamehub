import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createHttpServer } from '../src/http.js';
import { ReleaseMirror, UPDATE_PUBKEY, compareVersions, verifySignature } from '../src/release-mirror.js';
import { ReleaseReader } from '../src/releases.js';
import { SharedServers } from '../src/shared-servers.js';
import { ServerStore } from '../src/store.js';

const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64');

/** A minisign key pair like Tauri's, and signatures as in a .sig file. */
function signer() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const id = randomBytes(8);
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const pubkey = b64(`untrusted comment: minisign public key\n${b64(Buffer.concat([Buffer.from('Ed'), id, raw]))}\n`);
  const signFile = (data: Buffer, version: string) => {
    const comment = `timestamp:1\tfile:GameHub_${version}_x64-setup.exe`;
    const sig = sign(null, createHash('blake2b512').update(data).digest(), privateKey);
    const global = sign(null, Buffer.concat([sig, Buffer.from(comment)]), privateKey);
    return b64(`untrusted comment: signature from tauri secret key\n${b64(Buffer.concat([Buffer.from('ED'), id, sig]))}\ntrusted comment: ${comment}\n${b64(global)}\n`);
  };
  return { pubkey, signFile };
}

const key = signer();
const A = 'https://a.example/win';
const B = 'https://b.example/win';

function world() {
  const files = new Map<string, Buffer | string>();
  const put = (source: string, version: string, extra: { data?: Buffer; signature?: string; date?: string; notes?: string } = {}) => {
    const data = Buffer.from(`MZ installer ${version}`);
    const file = `GameHub-Setup-${version}.exe`;
    files.set(`${source}/${file}`, extra.data ?? data);
    files.set(
      `${source}/latest.json`,
      JSON.stringify({
        version,
        notes: extra.notes ?? 'notes',
        pub_date: extra.date ?? '2026-12-28T12:00:00Z',
        platforms: { 'windows-x86_64': { signature: extra.signature ?? key.signFile(data, version), url: `https://old.example/updates/win/${file}` } },
      }),
    );
  };
  const dir = mkdtempSync(path.join(tmpdir(), 'mirror-'));
  const mirror = new ReleaseMirror({
    updatesDir: dir,
    sources: [A, B],
    publicUrl: 'https://app.example/',
    pubkey: key.pubkey,
    fetch: (async (url: string) => (files.has(url) ? new Response(files.get(url) as string) : new Response('', { status: 404 }))) as unknown as typeof fetch,
  });
  const latest = () => JSON.parse(readFileSync(path.join(dir, 'win', 'latest.json'), 'utf8'));
  return { files, put, dir, mirror, latest };
}

describe('ReleaseMirror', () => {
  it('uses the key the app checks updates with', () => {
    const conf = JSON.parse(readFileSync(new URL('../../desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
    expect(UPDATE_PUBKEY).toBe(conf.plugins.updater.pubkey);
  });

  it('checks signatures', () => {
    const data = Buffer.from('installer');
    const signature = key.signFile(data, '1.2.3');
    expect(verifySignature(data, signature, key.pubkey)).toContain('GameHub_1.2.3_x64');
    expect(verifySignature(Buffer.from('installer!'), signature, key.pubkey)).toBeNull();
    expect(verifySignature(data, signature, signer().pubkey)).toBeNull();
    expect(verifySignature(data, b64(Buffer.from(signature, 'base64').toString().replace('1.2.3', '9.9.9')), key.pubkey)).toBeNull();
    expect(verifySignature(data, 'nonsense', key.pubkey)).toBeNull();
  });

  it('takes the newest release and points it at its own address', async () => {
    const w = world();
    w.put(A, '0.1.9');
    w.put(B, '0.1.15');
    expect(await w.mirror.check()).toBe(true);
    expect(w.latest()).toMatchObject({ version: '0.1.15', notes: 'notes', platforms: { 'windows-x86_64': { url: 'https://app.example/updates/win/GameHub-Setup-0.1.15.exe' } } });
    expect(readFileSync(path.join(w.dir, 'win', 'GameHub-Setup-0.1.15.exe'), 'utf8')).toBe('MZ installer 0.1.15');
    expect(await w.mirror.check()).toBe(false);
    expect(w.mirror.status).toMatchObject({ version: '0.1.15', problem: null });
  });

  it('never goes back, and takes a new build of the same version', async () => {
    const w = world();
    w.put(A, '0.2.0');
    await w.mirror.check();
    w.put(A, '0.1.0');
    expect(await w.mirror.check()).toBe(false);
    w.put(A, '0.2.0', { date: '2026-12-29T12:00:00Z', notes: 'fixed' });
    expect(await w.mirror.check()).toBe(true);
    expect(w.latest().notes).toBe('fixed');
  });

  it('refuses a changed installer and an old one with a new number, and keeps what it has', async () => {
    const w = world();
    w.put(A, '0.1.0');
    await w.mirror.check();
    w.put(A, '0.3.0', { data: Buffer.from('MZ evil') });
    expect(await w.mirror.check()).toBe(false);
    expect(w.mirror.status).toMatchObject({ version: '0.1.0', problem: expect.stringContaining('signature does not match') });
    const old = Buffer.from('MZ installer 0.1.0');
    w.put(A, '0.3.0', { data: old, signature: key.signFile(old, '0.1.0') });
    expect(await w.mirror.check()).toBe(false);
    expect(w.mirror.status.problem).toContain('another version');
    expect(w.latest().version).toBe('0.1.0');
    expect(existsSync(path.join(w.dir, 'win', 'GameHub-Setup-0.3.0.exe'))).toBe(false);
    // The other place still has a good one that is newer than ours.
    w.put(B, '0.2.0');
    expect(await w.mirror.check()).toBe(true);
    expect(w.latest().version).toBe('0.2.0');
  });

  it('keeps serving when no source answers, and only a few old installers', async () => {
    const w = world();
    for (const v of ['0.1.8', '0.1.9', '0.1.10', '0.1.11']) {
      w.put(A, v);
      await w.mirror.check();
    }
    expect(readdirSync(path.join(w.dir, 'win')).sort()).toEqual(['GameHub-Setup-0.1.10.exe', 'GameHub-Setup-0.1.11.exe', 'GameHub-Setup-0.1.9.exe', 'latest.json']);
    w.files.clear();
    expect(await w.mirror.check()).toBe(false);
    expect(w.mirror.status).toMatchObject({ version: '0.1.11', problem: expect.stringContaining('HTTP 404') });
    expect(compareVersions('0.1.9', '0.1.10')).toBeLessThan(0);
  });
});

describe('SharedServers', () => {
  const list = { servers: [{ address: '1.2.3.4:2302', name: 'One <b>', map: 'chernarusplus', players: 5, maxPlayers: 60, perspective: '1PP', modded: true, modIds: ['1', '2'] }] };

  it('loads a list once, renews it, and keeps the old one when that fails', async () => {
    let t = 1e12;
    let calls = 0;
    let ok = true;
    const s = new SharedServers('https://list', { now: () => t, fetch: (async () => (calls++, ok ? Response.json(list) : new Response('', { status: 502 }))) as unknown as typeof fetch });
    const [one, two] = await Promise.all([s.get('dayz', '1.2.3.4:2302'), s.get('dayz', '9.9.9.9:1')]);
    expect(one).toMatchObject({ players: 5, modCount: 2 });
    expect(two).toBeNull();
    expect(calls).toBe(1);
    ok = false;
    t += 20 * 60_000;
    expect(await s.get('dayz', '1.2.3.4:2302')).toMatchObject({ players: 5 });
    await s.get('dayz', '1.2.3.4:2302');
    expect(calls).toBe(2);
  });

  it('does not wait for a slow list', async () => {
    const s = new SharedServers('https://list', { waitMs: 20, fetch: (() => new Promise(() => {})) as unknown as typeof fetch });
    expect(await s.get('rust', '1.2.3.4:28015')).toBeNull();
  });
});

describe('the service on the VPS', () => {
  it('serves share pages and updates, takes mod lists, and has no server list', async () => {
    const w = world();
    w.put(A, '0.1.15');
    await w.mirror.check();
    const server = createHttpServer(new ServerStore(w.dir, 0), {
      clientIpHeader: 'cf-connecting-ip',
      updatesDir: w.dir,
      releases: new ReleaseReader(w.dir),
      app: {
        shared: async (game) => (game === 'asa' ? { name: 'Island <1>', map: 'TheIsland', players: 3, maxPlayers: 70 } : game === 'dayz' ? { name: 'Zone', map: 'enoch', players: 1, maxPlayers: 60, perspective: '1PP', modded: true, modCount: 12 } : null),
        health: () => ({ release: w.mirror.status }),
        home: 'https://www.example/',
      },
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const text = async (p: string) => (await fetch(base + p)).text();
      expect(await text('/s/1.2.3.4:2302')).toMatch(/Livonia · 1\/60 players · 1PP · 12 mods/);
      const ark = await text('/s/asa/1.2.3.4:7777');
      expect(ark).toContain('Island &lt;1&gt;');
      expect(ark).toContain('gamehub://connect/asa/1.2.3.4:7777');
      expect(await text('/s/rust/1.2.3.4:28015')).toContain('Rust server 1.2.3.4:28015');

      expect(JSON.parse(await text('/v1/app/latest'))).toMatchObject({ version: '0.1.15', url: '/updates/win/GameHub-Setup-0.1.15.exe' });
      const download = await fetch(`${base}/download/windows`);
      expect(download.headers.get('cloudflare-cdn-cache-control')).toBe('no-store');
      expect(await download.text()).toBe('MZ installer 0.1.15');
      expect(JSON.parse(await text('/health'))).toMatchObject({ ok: true, release: { version: '0.1.15' } });

      // An error here would stop the app from passing its mod lists on to LauncherDB.
      const report = await fetch(`${base}/v1/servers/mods`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reports: [] }) });
      expect(report.status).toBe(200);
      for (const p of ['/v1/servers', '/v1/games', '/v1/games/rust/servers', '/v1/stats', '/updates/win/..%2f..%2fx.json']) expect((await fetch(base + p)).status).toBe(404);
      const home = await fetch(`${base}/`, { redirect: 'manual' });
      expect(home.headers.get('location')).toBe('https://www.example/');

      // The rate limit goes by the visitor's address, not by the tunnel's.
      const as = (ip: string) => fetch(`${base}/health`, { headers: { 'cf-connecting-ip': ip } }).then((r) => r.status);
      for (let i = 0; i < 120; i++) await as('5.5.5.5');
      expect(await as('5.5.5.5')).toBe(429);
      expect(await as('6.6.6.6')).toBe(200);
    } finally {
      server.close();
    }
  });
});
