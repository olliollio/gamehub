import { existsSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { DAYZ_APP_ID } from './constants.js';
import { readVdf, vdfObject, vdfInt, isVdfObject } from './vdf.js';

export interface InstalledMod {
  workshopId: string;
  /** Size in bytes as reported by Steam (0 when unknown). */
  size: number;
  /** Workshop `time_updated` of the installed copy, unix seconds (0 when unknown). */
  timeUpdated: number;
  timeTouched: number;
  /** Display name from the mod's meta.cpp, if present. */
  name: string | null;
  /** Absolute path of the mod folder. */
  dir: string;
}

export interface InstalledModScan {
  mods: InstalledMod[];
  /** Lower-cased `@Folder` / `Folder` names from DayZ's `!Workshop` and `!dzsal` junction dirs → workshop id. */
  junctionMap: Record<string, string>;
}

export function workshopContentDir(libraryPath: string): string {
  return path.join(libraryPath, 'steamapps', 'workshop', 'content', DAYZ_APP_ID);
}

export function workshopDownloadDir(libraryPath: string): string {
  return path.join(libraryPath, 'steamapps', 'workshop', 'downloads', DAYZ_APP_ID);
}

interface AcfEntry {
  size: number;
  timeUpdated: number;
  timeTouched: number;
}

/**
 * Reads `appworkshop_221100.acf` of one library. Entries with size 0 are skipped,
 * because Steam writes them before the download has finished.
 */
export function readWorkshopAcf(libraryPath: string): Map<string, AcfEntry> {
  const parsed = readVdf(path.join(libraryPath, 'steamapps', 'workshop', `appworkshop_${DAYZ_APP_ID}.acf`));
  const appWorkshop = vdfObject(parsed ?? undefined, 'AppWorkshop');
  const installed = vdfObject(appWorkshop, 'WorkshopItemsInstalled') ?? {};
  const details = vdfObject(appWorkshop, 'WorkshopItemDetails') ?? {};

  const result = new Map<string, AcfEntry>();
  for (const [id, data] of Object.entries(installed)) {
    if (!isVdfObject(data)) continue;
    const size = vdfInt(data, 'size');
    if (size === 0) continue;
    const detail = details[id];
    result.set(id, {
      size,
      timeUpdated: vdfInt(data, 'timeupdated'),
      timeTouched: isVdfObject(detail) ? vdfInt(detail, 'timetouched') : 0,
    });
  }
  return result;
}

/** Reads the `name = "…"` entry of a mod's meta.cpp. */
export function readModName(modDir: string): string | null {
  try {
    const content = readFileSync(path.join(modDir, 'meta.cpp'), 'utf8');
    const match = content.match(/name\s*=\s*"([^"]+)"/);
    return match?.[1]?.trim() || null;
  } catch {
    return null;
  }
}

/** First library folder that contains the given mod, or null. */
export function findModDir(libraries: string[], workshopId: string): string | null {
  for (const lib of libraries) {
    const dir = path.join(workshopContentDir(lib), workshopId);
    if (existsSync(dir)) return dir;
  }
  return null;
}

const JUNCTION_DIRS = ['!Workshop', '!dzsal'];

/**
 * DayZ's own launcher (and DZSA) create NTFS junctions `DayZ\!Workshop\@ModName → …\221100\<id>`.
 * Resolving them gives a folder-name → workshop-id map that matches how servers name their mods.
 */
export function buildJunctionNameMap(libraries: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const lib of libraries) {
    const dayzDir = path.join(lib, 'steamapps', 'common', 'DayZ');
    for (const junctionFolder of JUNCTION_DIRS) {
      const dir = path.join(dayzDir, junctionFolder);
      let entries: string[];
      try {
        entries = readdirSync(dir);
      } catch {
        continue;
      }
      for (const entry of entries) {
        const id = resolveJunctionTarget(path.join(dir, entry));
        if (!id) continue;
        const bare = entry.replace(/^@/, '');
        map[entry.toLowerCase()] ??= id;
        map[`@${bare}`.toLowerCase()] ??= id;
        map[bare.toLowerCase()] ??= id;
      }
    }
  }
  return map;
}

function resolveJunctionTarget(linkPath: string): string | null {
  for (const resolve of [realpathSync, readlinkSync]) {
    try {
      const candidate = path.basename(String(resolve(linkPath)));
      if (/^\d{6,20}$/.test(candidate)) return candidate;
    } catch {
      // not a link or dangling – try the next method
    }
  }
  return null;
}

/**
 * Lists installed DayZ workshop mods across all libraries. Uses the workshop ACF
 * (accurate sizes and timestamps) and falls back to a directory scan for mods the
 * ACF does not know about (partial installs, manually copied mods).
 */
export function scanInstalledMods(libraries: string[]): InstalledModScan {
  const byId = new Map<string, InstalledMod>();

  for (const lib of libraries) {
    for (const [id, acf] of readWorkshopAcf(lib)) {
      if (byId.has(id)) continue;
      const dir = path.join(workshopContentDir(lib), id);
      if (!existsSync(dir)) continue;
      byId.set(id, { workshopId: id, ...acf, name: readModName(dir), dir });
    }
  }

  for (const lib of libraries) {
    const contentDir = workshopContentDir(lib);
    let entries: string[];
    try {
      entries = readdirSync(contentDir);
    } catch {
      continue;
    }
    for (const id of entries) {
      if (!/^\d+$/.test(id) || byId.has(id)) continue;
      const dir = path.join(contentDir, id);
      try {
        if (readdirSync(dir).length === 0) continue;
      } catch {
        continue;
      }
      byId.set(id, { workshopId: id, size: 0, timeUpdated: 0, timeTouched: 0, name: readModName(dir), dir });
    }
  }

  return { mods: [...byId.values()], junctionMap: buildJunctionNameMap(libraries) };
}

/**
 * Cheap change marker for `scanInstalledMods`: modification times of each library's
 * workshop ACF (Steam rewrites it when a mod is installed, updated or removed) and of the
 * content folder (changes when a mod folder appears or disappears). Two stat calls per
 * library instead of reading every mod, so callers can skip a rescan when nothing changed.
 */
export function installedModsFingerprint(libraries: string[]): string {
  const mtime = (file: string): string => {
    try {
      return String(statSync(file).mtimeMs);
    } catch {
      return '-';
    }
  };
  return libraries
    .map((lib) => `${lib}|${mtime(path.join(lib, 'steamapps', 'workshop', `appworkshop_${DAYZ_APP_ID}.acf`))}|${mtime(workshopContentDir(lib))}`)
    .join(';');
}

/** Lower-case, drop `@`, whitespace, `_`, `-` and a trailing version suffix like `v2.1`. */
export function normaliseModName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[@\s_-]/g, '')
    .replace(/v\d+[\d.]*$/i, '');
}

export interface ModMatchResult {
  /** Requirements that are satisfied, mapped to the installed workshop id. */
  installed: Array<{ required: string; workshopId: string }>;
  missing: string[];
}

/**
 * Checks which required mods are installed. A requirement is normally a workshop id,
 * but some data sources only provide names, so names are matched against meta.cpp
 * names and junction folder names as a fallback.
 */
export function matchRequiredMods(required: string[], scan: InstalledModScan): ModMatchResult {
  const installedIds = new Set(scan.mods.map((m) => m.workshopId));
  const byName = new Map<string, string>();
  for (const mod of scan.mods) {
    if (mod.name) byName.set(normaliseModName(mod.name), mod.workshopId);
  }
  const byJunction = new Map<string, string>();
  for (const [name, id] of Object.entries(scan.junctionMap)) {
    byJunction.set(normaliseModName(name), id);
  }

  const result: ModMatchResult = { installed: [], missing: [] };
  for (const raw of required) {
    const req = String(raw).trim();
    if (!req) continue;
    if (installedIds.has(req)) {
      result.installed.push({ required: req, workshopId: req });
      continue;
    }
    const norm = normaliseModName(req);
    const candidates = [
      scan.junctionMap[req.toLowerCase()],
      scan.junctionMap[`@${req}`.toLowerCase()],
      byName.get(norm),
      byJunction.get(norm),
    ];
    const hit = candidates.find((id): id is string => !!id && installedIds.has(id));
    if (hit) result.installed.push({ required: req, workshopId: hit });
    else result.missing.push(req);
  }
  return result;
}

export type ModFsState =
  | { state: 'installed' }
  | { state: 'downloading' }
  | null;

/**
 * Cheap filesystem probe used while Steam downloads a mod: a non-empty content
 * folder means installed, a non-empty staging folder means Steam is downloading.
 * Deliberately does not walk the tree (large mods have thousands of files).
 */
export function getModFsState(workshopId: string, libraries: string[]): ModFsState {
  for (const lib of libraries) {
    if (dirHasEntries(path.join(workshopContentDir(lib), workshopId))) return { state: 'installed' };
  }
  for (const lib of libraries) {
    if (dirHasEntries(path.join(workshopDownloadDir(lib), workshopId))) return { state: 'downloading' };
  }
  return null;
}

function dirHasEntries(dir: string): boolean {
  try {
    return readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}
