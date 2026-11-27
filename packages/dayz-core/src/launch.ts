import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from './logger.js';
import { silentLogger } from './logger.js';
import { resolveLoadOrder } from './load-order.js';
import { findModDir } from './workshop-local.js';

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;

export function isValidHost(host: string): boolean {
  if (/^[\d.]+$/.test(host)) return IPV4.test(host);
  return HOSTNAME.test(host);
}

export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port > 0 && port <= 65535;
}

/** Arguments GameHub controls itself; user-supplied duplicates are dropped. */
const RESERVED_ARGS = ['-connect', '-port', '-mod', '-password', '-name'];

/**
 * Splits the "additional launch parameters" setting like a shell would for
 * simple cases: whitespace separates, double quotes group.
 */
export function parseExtraArgs(input: string | null | undefined): string[] {
  if (!input?.trim()) return [];
  const tokens = input.match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
  return tokens
    .map((t) => t.replace(/"/g, ''))
    .filter((t) => t.length > 0)
    .filter((t) => !RESERVED_ARGS.some((r) => t.toLowerCase() === r || t.toLowerCase().startsWith(`${r}=`)));
}

export interface LaunchArgsInput {
  host: string;
  port: number;
  modDirs: string[];
  password?: string;
  profileName?: string;
  extraArgs?: string;
  /** `-window`: start in a window instead of fullscreen. */
  windowed?: boolean;
  /** `-world=empty`: skip loading the map behind the main menu, so DayZ starts faster. */
  emptyWorld?: boolean;
}

export function buildLaunchArgs(input: LaunchArgsInput): string[] {
  if (!isValidHost(input.host)) throw new Error(`Invalid server address: ${input.host}`);
  if (!isValidPort(input.port)) throw new Error(`Invalid server port: ${input.port}`);
  const args = [`-connect=${input.host}`, `-port=${input.port}`];
  if (input.modDirs.length > 0) args.push(`-mod=${input.modDirs.join(';')}`);
  if (input.password) args.push(`-password=${input.password}`);
  if (input.profileName) args.push(`-name=${input.profileName}`);
  // -nosplash skips the intro, -nolauncher stops DayZ from re-opening Bohemia's launcher.
  args.push('-nosplash', '-nolauncher');
  if (input.windowed) args.push('-window');
  if (input.emptyWorld) args.push('-world=empty');
  for (const extra of parseExtraArgs(input.extraArgs)) {
    if (!args.some((a) => a.toLowerCase() === extra.toLowerCase())) args.push(extra);
  }
  return args;
}

/** True for `\\server\share` and `//server/share` paths, which we refuse to execute from. */
export function isNetworkPath(p: string): boolean {
  return /^(\\\\|\/\/)/.test(p);
}

/**
 * The executable to start. DayZ_BE.exe starts BattlEye and then the game, which is
 * what public servers require; DayZ_x64.exe is the fallback for BattlEye-less setups.
 */
export function resolveDayZExecutable(dayzDir: string): string | null {
  if (!dayzDir || isNetworkPath(dayzDir) || !path.isAbsolute(dayzDir)) return null;
  for (const exe of ['DayZ_BE.exe', 'DayZ_x64.exe']) {
    const full = path.join(dayzDir, exe);
    if (existsSync(full)) return full;
  }
  return null;
}

export interface LaunchOptions {
  dayzDir: string;
  libraries: string[];
  host: string;
  port: number;
  modIds: string[];
  password?: string;
  profileName?: string;
  extraArgs?: string;
  windowed?: boolean;
  emptyWorld?: boolean;
}

export type LaunchResult =
  | { ok: true; executable: string; args: string[]; launchedMods: string[]; injectedMods: string[]; unresolvedMods: string[] }
  | { ok: false; error: string; unresolvedMods?: string[] };

export interface LaunchDeps {
  spawn?: typeof nodeSpawn;
  logger?: Logger;
}

/** Starts DayZ and connects to the server with the given mods. Resolves once the process has spawned. */
export function launchDayZ(options: LaunchOptions, deps: LaunchDeps = {}): Promise<LaunchResult> {
  const log = deps.logger ?? silentLogger;
  const spawn = deps.spawn ?? nodeSpawn;

  const executable = resolveDayZExecutable(options.dayzDir);
  if (!executable) {
    return Promise.resolve({ ok: false, error: `DayZ was not found in "${options.dayzDir}". Check the DayZ folder in the settings.` });
  }

  const { ordered, injected } = resolveLoadOrder(options.modIds, (id) => findModDir(options.libraries, id) !== null);
  const modDirs: string[] = [];
  const launchedMods: string[] = [];
  const unresolvedMods: string[] = [];
  for (const id of ordered) {
    const dir = findModDir(options.libraries, id);
    if (dir) {
      modDirs.push(dir);
      launchedMods.push(id);
    } else {
      unresolvedMods.push(id);
    }
  }
  if (unresolvedMods.length > 0) {
    // Joining with missing mods always ends in a kick; the UI must download them first.
    return Promise.resolve({ ok: false, error: `${unresolvedMods.length} required mod(s) are not installed.`, unresolvedMods });
  }

  let args: string[];
  try {
    args = buildLaunchArgs({ ...options, modDirs });
  } catch (err) {
    return Promise.resolve({ ok: false, error: (err as Error).message });
  }

  log.info('[Launch]', executable, `${launchedMods.length} mods`, injected.length ? `(injected ${injected.join(', ')})` : '');

  return new Promise((resolve) => {
    try {
      const child = spawn(executable, args, { cwd: options.dayzDir, detached: true, stdio: 'ignore', windowsHide: false });
      child.once('error', (err) => resolve({ ok: false, error: `Could not start DayZ: ${err.message}` }));
      child.once('spawn', () => {
        child.unref();
        resolve({ ok: true, executable, args, launchedMods, injectedMods: injected, unresolvedMods: [] });
      });
    } catch (err) {
      resolve({ ok: false, error: `Could not start DayZ: ${(err as Error).message}` });
    }
  });
}
