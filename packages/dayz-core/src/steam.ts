import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DAYZ_APP_ID } from './constants.js';
import { readVdf, isVdfObject, vdfObject, vdfString, vdfInt } from './vdf.js';

const DEFAULT_WINDOWS_STEAM_DIRS = [
  'C:\\Program Files (x86)\\Steam',
  'C:\\Program Files\\Steam',
  'D:\\Steam',
  'E:\\Steam',
];

/** Reads the Steam install dir from the Windows registry. Returns null elsewhere or on failure. */
export function readSteamPathFromRegistry(): string | null {
  if (process.platform !== 'win32') return null;
  const queries: Array<[string, string]> = [
    ['HKCU\\Software\\Valve\\Steam', 'SteamPath'],
    ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'],
    ['HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath'],
  ];
  for (const [key, value] of queries) {
    try {
      const out = execFileSync('reg', ['query', key, '/v', value], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 3000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const match = out.match(new RegExp(`${value}\\s+REG_\\w+\\s+(.+)`));
      const found = match?.[1]?.trim();
      if (found) return path.normalize(found);
    } catch {
      // key missing – try the next one
    }
  }
  return null;
}

export function isSteamDir(dir: string): boolean {
  return existsSync(path.join(dir, 'steam.exe')) || existsSync(path.join(dir, 'steamapps'));
}

/** Locate the Steam client directory (registry first, then common install paths). */
export function findSteamPath(): string | null {
  const fromRegistry = readSteamPathFromRegistry();
  if (fromRegistry && isSteamDir(fromRegistry)) return fromRegistry;
  for (const dir of DEFAULT_WINDOWS_STEAM_DIRS) {
    if (isSteamDir(dir)) return dir;
  }
  return null;
}

export interface SteamLibrary {
  /** Library root, e.g. `D:\SteamLibrary`. */
  path: string;
  /** App ids Steam reports as installed in this library (new libraryfolders format only). */
  appIds: string[];
}

/**
 * All Steam library folders, the main Steam dir first. Supports both the current
 * `libraryfolders` format (objects with `path`/`apps`) and the legacy `LibraryFolders`
 * format (numeric keys mapping directly to paths). Duplicates are removed case-insensitively.
 */
export function getSteamLibraries(steamPath: string | null | undefined): SteamLibrary[] {
  if (!steamPath) return [];
  const libraries: SteamLibrary[] = [{ path: path.normalize(steamPath), appIds: [] }];
  const seen = new Set([normaliseKey(steamPath)]);

  const parsed = readVdf(path.join(steamPath, 'steamapps', 'libraryfolders.vdf'));
  const root = vdfObject(parsed ?? undefined, 'libraryfolders');
  if (!root) return libraries;

  for (const [key, entry] of Object.entries(root)) {
    if (!/^\d+$/.test(key)) continue;
    let libPath: string | undefined;
    let appIds: string[] = [];
    if (typeof entry === 'string') {
      libPath = entry;
    } else if (isVdfObject(entry)) {
      libPath = vdfString(entry, 'path');
      const apps = vdfObject(entry, 'apps');
      appIds = apps ? Object.keys(apps) : [];
    }
    if (!libPath) continue;
    const normalised = path.normalize(libPath);
    const k = normaliseKey(normalised);
    if (seen.has(k)) {
      const existing = libraries.find((l) => normaliseKey(l.path) === k);
      if (existing && existing.appIds.length === 0) existing.appIds = appIds;
      continue;
    }
    seen.add(k);
    libraries.push({ path: normalised, appIds });
  }
  return libraries;
}

export function libraryPaths(steamPath: string | null | undefined): string[] {
  return getSteamLibraries(steamPath).map((l) => l.path);
}

/** Directory of the DayZ client install, or null if no library contains it. */
export function findDayZPath(steamPath: string | null | undefined): string | null {
  const libraries = getSteamLibraries(steamPath);
  // Libraries that declare DayZ come first, then the rest as a fallback.
  const ordered = [
    ...libraries.filter((l) => l.appIds.includes(DAYZ_APP_ID)),
    ...libraries.filter((l) => !l.appIds.includes(DAYZ_APP_ID)),
  ];
  for (const lib of ordered) {
    const dir = path.join(lib.path, 'steamapps', 'common', 'DayZ');
    if (existsSync(dir)) return dir;
  }
  return null;
}

export interface DayZBuildInfo {
  buildId: string;
  lastUpdated: number;
}

/** Local DayZ build id from `appmanifest_221100.acf`, used to detect version mismatches with servers. */
export function getLocalDayZBuild(steamPath: string | null | undefined): DayZBuildInfo | null {
  for (const lib of libraryPaths(steamPath)) {
    const manifest = readVdf(path.join(lib, 'steamapps', `appmanifest_${DAYZ_APP_ID}.acf`));
    const state = vdfObject(manifest ?? undefined, 'AppState');
    const buildId = vdfString(state, 'buildid');
    if (buildId) return { buildId, lastUpdated: vdfInt(state, 'LastUpdated') };
  }
  return null;
}

function normaliseKey(p: string): string {
  return path.normalize(p).replace(/[\\/]+$/, '').toLowerCase();
}
