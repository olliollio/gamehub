import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createHttpServer } from '../src/http.js';
import { ReleaseReader, parseLatestJson, parseLatestYml } from '../src/releases.js';
import { ServerStore } from '../src/store.js';

const LATEST = `version: 0.2.0
files:
  - url: GameHub-Setup-0.2.0.exe
    sha512: abc==
    size: 91234567
path: GameHub-Setup-0.2.0.exe
sha512: abc==
releaseDate: '2026-12-01T10:00:00.000Z'
`;

describe('parseLatestYml', () => {
  it('reads version, installer and checksum', () => {
    expect(parseLatestYml(LATEST)).toEqual({ version: '0.2.0', file: 'GameHub-Setup-0.2.0.exe', sha512: 'abc==', releaseDate: '2026-12-01T10:00:00.000Z' });
  });

  it('refuses odd file names', () => {
    expect(parseLatestYml('version: 1.0.0\npath: ../../etc/passwd\n')).toBeNull();
    expect(parseLatestYml('version: 1.0.0\npath: https://evil.example/x.exe\n')).toBeNull();
    expect(parseLatestYml('path: GameHub-Setup-1.0.0.exe\n')).toBeNull();
  });
});

const LATEST_JSON = JSON.stringify({
  version: '0.3.0',
  notes: '',
  pub_date: '2026-12-02T10:00:00Z',
  platforms: { 'windows-x86_64': { signature: 'sig', url: 'https://gamehub.example/updates/win/GameHub-Setup-0.3.0.exe' } },
});

describe('parseLatestJson', () => {
  it('reads version and installer name from the Tauri updater file', () => {
    expect(parseLatestJson(LATEST_JSON)).toEqual({ version: '0.3.0', file: 'GameHub-Setup-0.3.0.exe', sha512: null, releaseDate: '2026-12-02T10:00:00Z' });
  });

  it('refuses broken files and odd names', () => {
    expect(parseLatestJson('{')).toBeNull();
    expect(parseLatestJson(JSON.stringify({ version: '1.0.0', platforms: { 'windows-x86_64': { url: 'https://x/evil.sh' } } }))).toBeNull();
    expect(parseLatestJson(JSON.stringify({ platforms: {} }))).toBeNull();
  });
});

describe('release endpoints', () => {
  it('prefers latest.json over latest.yml', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'updates-'));
    mkdirSync(path.join(dir, 'win'));
    writeFileSync(path.join(dir, 'win', 'latest.yml'), LATEST);
    expect(await new ReleaseReader(dir).latest()).toMatchObject({ version: '0.2.0' });
    writeFileSync(path.join(dir, 'win', 'latest.json'), LATEST_JSON);
    expect(await new ReleaseReader(dir).latest()).toMatchObject({ version: '0.3.0', url: '/updates/win/GameHub-Setup-0.3.0.exe' });
  });

  it('serve the latest version and redirect downloads to the installer', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'updates-'));
    const releases = new ReleaseReader(dir);
    const server = createHttpServer(new ServerStore(dir, 1000), { releases });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect((await fetch(`${base}/v1/app/latest`)).status).toBe(404);

      mkdirSync(path.join(dir, 'win'));
      writeFileSync(path.join(dir, 'win', 'latest.yml'), LATEST);
      const fresh = createHttpServer(new ServerStore(dir, 1000), { releases: new ReleaseReader(dir) });
      await new Promise<void>((r) => fresh.listen(0, '127.0.0.1', () => r()));
      const base2 = `http://127.0.0.1:${(fresh.address() as AddressInfo).port}`;
      try {
        const latest = await (await fetch(`${base2}/v1/app/latest`)).json();
        expect(latest).toMatchObject({ version: '0.2.0', url: '/updates/win/GameHub-Setup-0.2.0.exe' });
        const dl = await fetch(`${base2}/download/windows`, { redirect: 'manual' });
        expect(dl.status).toBe(302);
        expect(dl.headers.get('location')).toBe('/updates/win/GameHub-Setup-0.2.0.exe');
      } finally {
        fresh.close();
      }
    } finally {
      server.close();
    }
  });

  it('serves update files itself when asked to (no web server in front)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'updates-'));
    mkdirSync(path.join(dir, 'win'));
    writeFileSync(path.join(dir, 'win', 'latest.json'), LATEST_JSON);
    writeFileSync(path.join(dir, 'win', 'GameHub-Setup-0.3.0.exe'), 'MZ-installer');
    writeFileSync(path.join(dir, 'win', '.env'), 'STEAM_API_KEY=secret');
    writeFileSync(path.join(dir, 'secret.json'), '{}');
    const server = createHttpServer(new ServerStore(dir, 1000), { releases: new ReleaseReader(dir), updatesDir: dir });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const json = await fetch(`${base}/updates/win/latest.json`);
      expect(json.status).toBe(200);
      expect(json.headers.get('cache-control')).toBe('no-cache');
      expect(await json.json()).toMatchObject({ version: '0.3.0' });
      const exe = await fetch(`${base}/updates/win/GameHub-Setup-0.3.0.exe`);
      expect(exe.headers.get('content-type')).toBe('application/octet-stream');
      expect(await exe.text()).toBe('MZ-installer');
      expect((await fetch(`${base}/updates/win/.env`)).status).toBe(404);
      expect((await fetch(`${base}/updates/win/missing.exe`)).status).toBe(404);
      expect((await fetch(`${base}/updates/win/..%2Fsecret.json`)).status).toBe(404);
      expect((await fetch(`${base}/updates/secret.json`)).status).toBe(404);
      const latest = await fetch(`${base}/v1/app/latest`);
      expect(latest.headers.get('access-control-allow-origin')).toBe('*');
    } finally {
      server.close();
    }
  });

  it('does not serve update files unless configured', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'updates-'));
    mkdirSync(path.join(dir, 'win'));
    writeFileSync(path.join(dir, 'win', 'latest.json'), LATEST_JSON);
    const server = createHttpServer(new ServerStore(dir, 1000), { releases: new ReleaseReader(dir) });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect((await fetch(`${base}/updates/win/latest.json`)).status).toBe(404);
    } finally {
      server.close();
    }
  });

  it('answers 404 when no update folder is configured', async () => {
    expect(await new ReleaseReader(null).latest()).toBeNull();
  });
});
