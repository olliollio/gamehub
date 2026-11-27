import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cloneDayZProfile, isValidProfileName, listDayZProfiles, profileNameOf } from '../src/profiles.js';
import { describeServerProcess, inNetwork, isPrivateIPv4, parseServerCfg, privateNetworks, splitCommandLine } from '../src/local-servers.js';
import { diagnoseSetup, redact, setupReport, type SetupFacts } from '../src/diagnostics.js';
import { buildLaunchArgs } from '../src/launch.js';

function fakeDocuments() {
  const docs = mkdtempSync(path.join(tmpdir(), 'docs-'));
  const main = path.join(docs, 'DayZ');
  mkdirSync(main);
  for (const f of ['chars.DayZProfile', 'news.DayZProfile', 'profile.vars.DayZProfile', 'DayZ.cfg']) writeFileSync(path.join(main, f), 'x');
  writeFileSync(path.join(main, 'Olli_settings.DayZProfile'), 'version=1;\nplayerName="olli";\nfov=0.9;\n', 'latin1');
  writeFileSync(path.join(main, 'Olli.core.xml'), '<core/>');
  writeFileSync(path.join(main, 'Olli.dayz_preset_User.xml'), '<keys/>');
  const other = path.join(docs, 'DayZ Other Profiles', 'Server');
  mkdirSync(other, { recursive: true });
  writeFileSync(path.join(other, 'Server_settings.DayZProfile'), 'version=1;');
  // A stray folder without its own profile file is not a profile.
  mkdirSync(path.join(docs, 'DayZ Other Profiles', 'Empty'));
  return docs;
}

describe('DayZ profiles', () => {
  it('recognises profile files and ignores engine files', () => {
    expect(profileNameOf('Olli_settings.DayZProfile')).toBe('Olli');
    expect(profileNameOf('Olli.dayz_preset_User.xml')).toBe('Olli');
    expect(profileNameOf('chars.DayZProfile')).toBeNull();
    expect(profileNameOf('profile.vars.DayZProfile')).toBeNull();
  });

  it('lists main and other profiles', () => {
    const docs = fakeDocuments();
    const profiles = listDayZProfiles(docs);
    expect(profiles.map((p) => [p.name, p.location, p.hasKeybinds]).sort()).toEqual([
      ['Olli', 'main', true],
      ['Server', 'other', false],
    ]);
  });

  it('clones a profile with keybinds under a new name', () => {
    const docs = fakeDocuments();
    const result = cloneDayZProfile(docs, 'olli', 'Bandit');
    expect(result.ok).toBe(true);
    const dir = path.join(docs, 'DayZ Other Profiles', 'Bandit');
    expect(existsSync(path.join(dir, 'Bandit.dayz_preset_User.xml'))).toBe(true);
    expect(existsSync(path.join(dir, 'Bandit.core.xml'))).toBe(true);
    expect(existsSync(path.join(dir, 'profile.vars.DayZProfile'))).toBe(true);
    expect(readFileSync(path.join(dir, 'Bandit_settings.DayZProfile'), 'latin1')).toContain('playerName="Bandit";');
    expect(listDayZProfiles(docs).map((p) => p.name)).toContain('Bandit');

    expect(cloneDayZProfile(docs, 'Olli', 'Bandit')).toMatchObject({ ok: false });
    expect(cloneDayZProfile(docs, 'Nobody', 'X')).toMatchObject({ ok: false });
    expect(cloneDayZProfile(docs, 'Olli', 'bad/name')).toMatchObject({ ok: false });
  });

  it('validates profile names', () => {
    expect(isValidProfileName('Survivor 42')).toBe(true);
    expect(isValidProfileName('')).toBe(false);
    expect(isValidProfileName(' lead')).toBe(false);
    expect(isValidProfileName('a:b')).toBe(false);
    expect(isValidProfileName('CON')).toBe(false);
    expect(isValidProfileName('x'.repeat(33))).toBe(false);
  });
});

describe('launch options', () => {
  it('adds window and empty-world flags once', () => {
    const args = buildLaunchArgs({ host: '1.2.3.4', port: 2302, modDirs: [], windowed: true, emptyWorld: true, extraArgs: '-window -cpuCount=4' });
    expect(args.filter((a) => a === '-window')).toHaveLength(1);
    expect(args).toContain('-world=empty');
    expect(args).toContain('-cpuCount=4');
  });
});

describe('local servers', () => {
  it('reads a DayZServer command line and its config', () => {
    const exe = 'C:\\DayZServer\\DayZServer_x64.exe';
    const cfg = `hostname = "My Test Server"; // name
password = "secret";
steamQueryPort = 27020;
class Missions { class DayZ { template="dayzOffline.chernarusplus"; }; };
`;
    const proc = describeServerProcess(42, exe, `"${exe}" -config=serverDZ.cfg -port=2402 "-mod=@CF;@Expansion" -serverMod=@Admin`, (f) =>
      f === path.join('C:\\DayZServer', 'serverDZ.cfg') ? cfg : null,
    );
    expect(proc).toMatchObject({ gamePort: 2402, queryPort: 27020, name: 'My Test Server', passwordProtected: true, mods: ['@CF', '@Expansion'], serverMods: ['@Admin'] });

    const bare = describeServerProcess(1, exe, `${exe}`, () => null);
    expect(bare).toMatchObject({ gamePort: 2302, queryPort: 27016, name: null, configPath: null });
  });

  it('parses top-level config values only', () => {
    expect(parseServerCfg('a = 1;\nclass X {\n b = 2;\n};\nc="x";')).toEqual({ a: '1', c: 'x' });
    expect(splitCommandLine('"C:\\a b\\x.exe" -port=1 "-mod=@a;@b c"')).toEqual(['C:\\a b\\x.exe', '-port=1', '-mod=@a;@b c']);
  });

  it('only treats private networks as LAN', () => {
    expect(isPrivateIPv4('192.168.1.20')).toBe(true);
    expect(isPrivateIPv4('172.20.0.1')).toBe(true);
    expect(isPrivateIPv4('8.8.8.8')).toBe(false);
    const nets = privateNetworks({
      eth: [
        { address: '192.168.1.20', netmask: '255.255.255.0', family: 'IPv4', internal: false, mac: '', cidr: null },
        { address: '85.1.2.3', netmask: '255.255.255.0', family: 'IPv4', internal: false, mac: '', cidr: null },
      ],
    } as never);
    expect(nets).toEqual([{ address: '192.168.1.20', netmask: '255.255.255.0', broadcast: '192.168.1.255' }]);
    expect(inNetwork('192.168.1.99', nets[0]!)).toBe(true);
    expect(inNetwork('192.168.2.99', nets[0]!)).toBe(false);
  });
});

describe('setup diagnostics', () => {
  const ok: SetupFacts = {
    platform: 'win32',
    appVersion: '0.1.0',
    steamPath: 'C:\\Steam',
    steamDirValid: true,
    steamProcessRunning: true,
    steamworksReady: true,
    steamworksError: null,
    steamworksDisabled: false,
    elevated: false,
    dayzPath: 'D:\\Steam\\steamapps\\common\\DayZ',
    dayzExeFound: true,
    dayzInstalledInSteam: true,
    dayzBuild: '1',
  };

  it('finds nothing on a working setup', () => {
    expect(diagnoseSetup(ok)).toEqual([]);
  });

  it('names the cause', () => {
    expect(diagnoseSetup({ ...ok, steamProcessRunning: false, steamworksReady: false }).map((p) => p.code)).toEqual(['steam-not-running']);
    expect(diagnoseSetup({ ...ok, steamworksReady: false, elevated: true }).map((p) => p.code)).toEqual(['elevated']);
    expect(diagnoseSetup({ ...ok, steamworksReady: false }).map((p) => p.code)).toEqual(['steam-api-failed']);
    expect(diagnoseSetup({ ...ok, dayzExeFound: false, dayzInstalledInSteam: false }).map((p) => p.code)).toEqual(['dayz-not-installed']);
    expect(diagnoseSetup({ ...ok, steamPath: null, dayzPath: null }).map((p) => p.code)).toEqual(['steam-not-found', 'dayz-path-missing']);
  });

  it('redacts the user name and home folder from the report', () => {
    const report = setupReport({ ...ok, steamworksError: 'failed at C:\\Users\\Olli\\x', dayzPath: 'C:\\Users\\Olli\\DayZ' }, [], 'C:\\Users\\Olli', 'Olli');
    expect(report).not.toMatch(/Olli/);
    expect(report).toContain('%USERPROFILE%');
    expect(redact('hi olli', '', 'Olli')).toBe('hi <user>');
  });
});
