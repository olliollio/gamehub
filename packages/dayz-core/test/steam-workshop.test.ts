import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findDayZPath, getLocalDayZBuild, getSteamLibraries } from '../src/steam.js';
import { getModFsState, installedModsFingerprint, matchRequiredMods, normaliseModName, scanInstalledMods, workshopContentDir } from '../src/workshop-local.js';
import { ModUpdateChecker } from '../src/mod-updates.js';
import type { PublishedFileDetails } from '../src/workshop-api.js';

const vdfPath = (p: string) => p.replace(/\\/g, '\\\\');

function fakeSteam() {
  const steam = mkdtempSync(path.join(tmpdir(), 'steam-'));
  const lib2 = mkdtempSync(path.join(tmpdir(), 'steamlib-'));
  mkdirSync(path.join(steam, 'steamapps'), { recursive: true });
  writeFileSync(
    path.join(steam, 'steamapps', 'libraryfolders.vdf'),
    `"libraryfolders"
{
\t"0"
\t{
\t\t"path"\t\t"${vdfPath(steam)}"
\t\t"apps" { "228980" "1" }
\t}
\t"1"
\t{
\t\t"path"\t\t"${vdfPath(lib2)}"
\t\t"apps"
\t\t{
\t\t\t"221100"\t\t"16000000000"
\t\t}
\t}
}
`,
  );
  // DayZ + workshop live in the second library
  mkdirSync(path.join(lib2, 'steamapps', 'common', 'DayZ'), { recursive: true });
  writeFileSync(
    path.join(lib2, 'steamapps', 'appmanifest_221100.acf'),
    `"AppState"\n{\n\t"appid"\t"221100"\n\t"buildid"\t"20531415"\n\t"LastUpdated"\t"1764000000"\n}\n`,
  );
  const content = path.join(lib2, 'steamapps', 'workshop', 'content', '221100');
  for (const [id, name] of [
    ['1559212036', 'Community Framework'],
    ['2545327648', 'Dabs Framework v1.2'],
    ['3000000001', null],
  ] as const) {
    mkdirSync(path.join(content, id), { recursive: true });
    writeFileSync(path.join(content, id, name ? 'meta.cpp' : 'mod.cpp'), name ? `protocol = 1;\nname = "${name}";\n` : 'x');
  }
  writeFileSync(
    path.join(lib2, 'steamapps', 'workshop', 'appworkshop_221100.acf'),
    `"AppWorkshop"
{
\t"appid"\t"221100"
\t"WorkshopItemsInstalled"
\t{
\t\t"1559212036" { "size" "1000" "timeupdated" "1700000000" }
\t\t"2545327648" { "size" "2000" "timeupdated" "1700000000" }
\t\t"4000000000" { "size" "0" "timeupdated" "1700000000" }
\t}
\t"WorkshopItemDetails"
\t{
\t\t"1559212036" { "timetouched" "1700000500" }
\t}
}
`,
  );
  mkdirSync(path.join(lib2, 'steamapps', 'workshop', 'downloads', '221100', '5000000000'), { recursive: true });
  writeFileSync(path.join(lib2, 'steamapps', 'workshop', 'downloads', '221100', '5000000000', 'chunk'), 'x');
  return { steam, lib2 };
}

describe('Steam libraries', () => {
  it('reads libraryfolders.vdf, finds DayZ and its build id', () => {
    const { steam, lib2 } = fakeSteam();
    const libs = getSteamLibraries(steam);
    expect(libs.map((l) => l.path)).toEqual([path.normalize(steam), path.normalize(lib2)]);
    expect(libs[1]!.appIds).toContain('221100');
    expect(findDayZPath(steam)).toBe(path.join(lib2, 'steamapps', 'common', 'DayZ'));
    expect(getLocalDayZBuild(steam)).toEqual({ buildId: '20531415', lastUpdated: 1764000000 });
  });

  it('copes with a missing Steam dir', () => {
    expect(getSteamLibraries(null)).toEqual([]);
    expect(findDayZPath(path.join(tmpdir(), 'does-not-exist'))).toBeNull();
  });
});

describe('installed mods', () => {
  it('combines ACF data with a directory scan and skips incomplete entries', () => {
    const { steam } = fakeSteam();
    const scan = scanInstalledMods(getSteamLibraries(steam).map((l) => l.path));
    const byId = Object.fromEntries(scan.mods.map((m) => [m.workshopId, m]));
    expect(Object.keys(byId).sort()).toEqual(['1559212036', '2545327648', '3000000001']);
    expect(byId['1559212036']).toMatchObject({ size: 1000, timeUpdated: 1700000000, timeTouched: 1700000500, name: 'Community Framework' });
    expect(byId['3000000001']).toMatchObject({ size: 0, name: null });
  });

  it('fingerprint changes when the workshop ACF or the set of mod folders changes', () => {
    const { steam } = fakeSteam();
    const libs = getSteamLibraries(steam).map((l) => l.path);
    const before = installedModsFingerprint(libs);
    expect(installedModsFingerprint(libs)).toBe(before);
    const content = workshopContentDir(libs[libs.length - 1]!);
    mkdirSync(content, { recursive: true });
    const later = new Date(Date.now() + 60_000);
    utimesSync(content, later, later);
    expect(installedModsFingerprint(libs)).not.toBe(before);
  });

  it('matches requirements by id, meta.cpp name and junction name', () => {
    const { steam } = fakeSteam();
    const scan = scanInstalledMods(getSteamLibraries(steam).map((l) => l.path));
    scan.junctionMap['@mymod'] = '3000000001';
    const r = matchRequiredMods(['1559212036', '@Dabs_Framework', 'MyMod', '9999999999'], scan);
    expect(r.installed).toEqual([
      { required: '1559212036', workshopId: '1559212036' },
      { required: '@Dabs_Framework', workshopId: '2545327648' },
      { required: 'MyMod', workshopId: '3000000001' },
    ]);
    expect(r.missing).toEqual(['9999999999']);
  });

  it('normalises names', () => {
    expect(normaliseModName('@Dabs Framework v1.2')).toBe('dabsframework');
    expect(normaliseModName('AK74v2Enhanced')).toBe('ak74v2enhanced');
  });

  it('reports download state from the filesystem', () => {
    const { steam } = fakeSteam();
    const libs = getSteamLibraries(steam).map((l) => l.path);
    expect(getModFsState('1559212036', libs)).toEqual({ state: 'installed' });
    expect(getModFsState('5000000000', libs)).toEqual({ state: 'downloading' });
    expect(getModFsState('42', libs)).toBeNull();
  });
});

describe('ModUpdateChecker', () => {
  const details = (id: string, timeUpdated: number | null): PublishedFileDetails => ({
    workshopId: id,
    result: 1,
    title: id,
    timeUpdated,
    fileSize: 1,
    banned: false,
    visibility: 0,
    available: true,
    discordInvites: [],
  });
  const mod = (id: string, timeUpdated: number) => ({ workshopId: id, size: 1, timeUpdated, timeTouched: 0, name: null, dir: id });
  const now = 1_800_000_000_000;

  it('classifies outdated, recent and unknown mods and honours grace stamps', async () => {
    const stampsPath = path.join(mkdtempSync(path.join(tmpdir(), 'stamps-')), 'stamps.json');
    let calls = 0;
    const checker = new ModUpdateChecker({
      stampsPath,
      now: () => now,
      fetchDetails: async (ids) => {
        calls++;
        return {
          details: new Map(ids.filter((id) => id !== '3').map((id) => [id, details(id, id === '1' ? 1_700_000_000 : now / 1000 - 3600)])),
          failed: ids.includes('3') ? ['3'] : [],
        };
      },
    });
    const report = await checker.check([mod('1', 1_600_000_000), mod('2', now / 1000 - 3600), mod('3', 1)]);
    expect(report.outdated).toEqual(['1']);
    expect(report.upToDate).toEqual(['2']);
    expect(report.recentlyUpdated).toEqual(['2']);
    expect(report.unknown).toEqual(['3']);
    expect(report.apiError).toBe(false);

    checker.markUpdated(['1']);
    expect((await checker.check([mod('1', 1_600_000_000)])).outdated).toEqual([]);
    expect(calls).toBe(1); // second check served from cache

    const reloaded = new ModUpdateChecker({ stampsPath, now: () => now, fetchDetails: async (ids) => ({ details: new Map(ids.map((id) => [id, details(id, 1_700_000_000)])), failed: [] }) });
    expect((await reloaded.check([mod('1', 1_600_000_000)])).outdated).toEqual([]);
  });
});
