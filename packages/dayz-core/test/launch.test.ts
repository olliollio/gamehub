import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { buildLaunchArgs, isNetworkPath, isValidHost, launchDayZ, parseExtraArgs, resolveDayZExecutable } from '../src/launch.js';
import { CF_ID, DABS_ID, resolveLoadOrder } from '../src/load-order.js';

describe('host and port validation', () => {
  it('accepts IPv4 and hostnames, rejects argument injection', () => {
    expect(isValidHost('192.168.0.1')).toBe(true);
    expect(isValidHost('dayz.example.com')).toBe(true);
    expect(isValidHost('1.2.3.4 -mod=C:\\evil')).toBe(false);
    expect(isValidHost('256.1.1.1')).toBe(false);
    expect(() => buildLaunchArgs({ host: '1.2.3.4', port: 70000, modDirs: [] })).toThrow(/port/);
  });
});

describe('parseExtraArgs', () => {
  it('splits on whitespace, keeps quoted groups and drops reserved arguments', () => {
    expect(parseExtraArgs('-world=empty "-profiles=C:\\My Profiles" -connect=6.6.6.6 -mod=x -cpuCount=4')).toEqual([
      '-world=empty',
      '-profiles=C:\\My Profiles',
      '-cpuCount=4',
    ]);
    expect(parseExtraArgs('   ')).toEqual([]);
  });
});

describe('buildLaunchArgs', () => {
  it('produces the connect, mod and default flags', () => {
    expect(buildLaunchArgs({ host: '1.2.3.4', port: 2302, modDirs: ['A', 'B'], password: 'pw', extraArgs: '-world=empty' })).toEqual([
      '-connect=1.2.3.4',
      '-port=2302',
      '-mod=A;B',
      '-password=pw',
      '-nosplash',
      '-nolauncher',
      '-world=empty',
    ]);
  });
});

describe('resolveLoadOrder', () => {
  it('moves frameworks first and injects installed CF', () => {
    const r = resolveLoadOrder(['111', '2291785437', '222'], (id) => id === CF_ID || id === DABS_ID);
    expect(r.injected).toEqual([CF_ID, DABS_ID]);
    expect(r.ordered).toEqual([CF_ID, DABS_ID, '2291785437', '111', '222']);
  });

  it('does not inject Dabs without Expansion, nor anything for vanilla servers', () => {
    expect(resolveLoadOrder(['111'], () => true).injected).toEqual([CF_ID]);
    expect(resolveLoadOrder([], () => true).ordered).toEqual([]);
  });
});

describe('resolveDayZExecutable', () => {
  it('prefers DayZ_BE.exe and refuses network paths', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dayz-'));
    writeFileSync(path.join(dir, 'DayZ_x64.exe'), '');
    expect(resolveDayZExecutable(dir)).toBe(path.join(dir, 'DayZ_x64.exe'));
    writeFileSync(path.join(dir, 'DayZ_BE.exe'), '');
    expect(resolveDayZExecutable(dir)).toBe(path.join(dir, 'DayZ_BE.exe'));
    expect(isNetworkPath('\\\\evil\\share')).toBe(true);
    expect(resolveDayZExecutable('\\\\evil\\share')).toBeNull();
  });
});

describe('launchDayZ', () => {
  function setup() {
    const root = mkdtempSync(path.join(tmpdir(), 'gh-launch-'));
    const dayzDir = path.join(root, 'steamapps', 'common', 'DayZ');
    mkdirSync(dayzDir, { recursive: true });
    writeFileSync(path.join(dayzDir, 'DayZ_BE.exe'), '');
    for (const id of [CF_ID, '111']) mkdirSync(path.join(root, 'steamapps', 'workshop', 'content', '221100', id), { recursive: true });
    return { root, dayzDir };
  }

  function fakeSpawn(calls: Array<{ exe: string; args: string[] }>) {
    return ((exe: string, args: string[]) => {
      calls.push({ exe, args });
      const child = new EventEmitter() as EventEmitter & { unref: () => void };
      child.unref = () => {};
      queueMicrotask(() => child.emit('spawn'));
      return child;
    }) as never;
  }

  it('spawns DayZ with resolved mod folders', async () => {
    const { root, dayzDir } = setup();
    const calls: Array<{ exe: string; args: string[] }> = [];
    const result = await launchDayZ(
      { dayzDir, libraries: [root], host: '1.2.3.4', port: 2302, modIds: ['111'] },
      { spawn: fakeSpawn(calls) },
    );
    expect(result.ok).toBe(true);
    expect(calls[0]!.exe).toBe(path.join(dayzDir, 'DayZ_BE.exe'));
    const modArg = calls[0]!.args.find((a) => a.startsWith('-mod='))!;
    expect(modArg.split(';')[0]).toContain(CF_ID);
  });

  it('refuses to launch when a mod is missing', async () => {
    const { root, dayzDir } = setup();
    const calls: Array<{ exe: string; args: string[] }> = [];
    const result = await launchDayZ(
      { dayzDir, libraries: [root], host: '1.2.3.4', port: 2302, modIds: ['111', '999'] },
      { spawn: fakeSpawn(calls) },
    );
    expect(result).toMatchObject({ ok: false, unresolvedMods: ['999'] });
    expect(calls).toHaveLength(0);
  });
});
