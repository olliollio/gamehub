import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createHttpServer } from '../src/http.js';
import { ReleaseReader, parseLatestYml } from '../src/releases.js';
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

describe('release endpoints', () => {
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

  it('answers 404 when no update folder is configured', async () => {
    expect(await new ReleaseReader(null).latest()).toBeNull();
  });
});
