import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createHttpServer } from '../src/http.js';
import { ReleaseReader } from '../src/releases.js';
import { ServerStore } from '../src/store.js';
import { UsageStats, isStatsKey } from '../src/usage.js';

const DAY = 86_400_000;
const KEY = 'k'.repeat(32);

describe('UsageStats', () => {
  it('counts per day, people once per day, and stores no addresses', () => {
    let t = Date.parse('2026-12-19T10:00:00Z');
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'usage-')), 'usage.json');
    const usage = new UsageStats(file, () => t);
    usage.record('download', '1.2.3.4');
    usage.record('download', '1.2.3.4');
    usage.record('download', '5.6.7.8');
    usage.record('updateCheck', '1.2.3.4');
    usage.record('updateCheck', '1.2.3.4');
    usage.record('installer', '1.2.3.4');
    t += DAY;
    usage.record('download', '1.2.3.4');
    const summary = usage.summary();
    expect(summary.total).toEqual({ downloads: 4, installers: 1 });
    expect(summary.days).toEqual([
      { date: '2026-12-20', downloads: 1, downloaders: 1, installers: 0, activeApps: 0 },
      { date: '2026-12-19', downloads: 3, downloaders: 2, installers: 1, activeApps: 1 },
    ]);
    usage.save();
    const saved = readFileSync(file, 'utf8');
    expect(saved).not.toContain('1.2.3.4');
    const again = new UsageStats(file, () => t);
    again.load();
    expect(again.summary().total.downloads).toBe(4);
  });

  it('checks the key', () => {
    expect(isStatsKey(KEY, KEY)).toBe(true);
    expect(isStatsKey('wrong', KEY)).toBe(false);
    expect(isStatsKey(null, KEY)).toBe(false);
    expect(isStatsKey(KEY, null)).toBe(false);
  });
});

describe('/v1/stats', () => {
  it('counts website downloads and update checks, and shows them only with the key', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'usage-http-'));
    mkdirSync(path.join(dir, 'win'));
    writeFileSync(
      path.join(dir, 'win', 'latest.json'),
      JSON.stringify({ version: '0.3.0', platforms: { 'windows-x86_64': { signature: 's', url: 'https://gamehub.example/updates/win/GameHub-Setup-0.3.0.exe' } } }),
    );
    writeFileSync(path.join(dir, 'win', 'GameHub-Setup-0.3.0.exe'), 'MZ');
    const usage = new UsageStats(null);
    const server = createHttpServer(new ServerStore(dir, 1000), { releases: new ReleaseReader(dir), updatesDir: dir, usage, statsKey: KEY });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      await fetch(`${base}/v1/app/latest`); // the website asking for the version is no download
      expect((await fetch(`${base}/download/windows`, { redirect: 'manual' })).status).toBe(302);
      await (await fetch(`${base}/updates/win/latest.json`)).text();
      await (await fetch(`${base}/updates/win/GameHub-Setup-0.3.0.exe`)).text();

      expect((await fetch(`${base}/v1/stats`)).status).toBe(404);
      expect((await fetch(`${base}/v1/stats?key=wrong`)).status).toBe(404);
      const json = (await (await fetch(`${base}/v1/stats?key=${KEY}&format=json`)).json()) as ReturnType<UsageStats['summary']>;
      expect(json.total).toEqual({ downloads: 1, installers: 1 });
      expect(json.days[0]).toMatchObject({ downloads: 1, downloaders: 1, activeApps: 1, installers: 1 });
      const page = await fetch(`${base}/v1/stats?key=${KEY}`);
      expect(page.headers.get('content-type')).toContain('text/html');
      expect(await page.text()).toContain('1 downloads in total');
    } finally {
      server.close();
    }
  });

  it('is off without a key', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'usage-off-'));
    const server = createHttpServer(new ServerStore(dir, 1000), { usage: new UsageStats(null) });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect((await fetch(`${base}/v1/stats?key=`)).status).toBe(404);
    } finally {
      server.close();
    }
  });
});
