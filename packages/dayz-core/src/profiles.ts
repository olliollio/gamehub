import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * DayZ player profiles.
 *
 * A profile called "Bob" is a set of files: `Bob_settings.DayZProfile` (game options),
 * `Bob.core.xml` and `Bob.dayz_preset_User.xml` (control presets and keybinds). The profile of
 * the Windows account lives in `Documents\DayZ`; every other one DayZ creates in
 * `Documents\DayZ Other Profiles\<name>` when it is started with `-name=<name>`. The name is
 * also the in-game name other players see.
 *
 * The DayZ folder also holds engine files with the same extension (`chars.DayZProfile`,
 * `news.DayZProfile`, `profile.vars.DayZProfile`), so profiles are recognised by the
 * per-profile suffixes only.
 */

export const MAIN_PROFILE_DIR = 'DayZ';
export const OTHER_PROFILES_DIR = 'DayZ Other Profiles';

const SETTINGS_SUFFIX = '_settings.DayZProfile';
const CORE_SUFFIX = '.core.xml';
const PRESET_SUFFIX = '.dayz_preset_User.xml';
/** Shared file of a profile folder; copied along so a clone keeps its variables. */
const VARS_FILE = 'profile.vars.DayZProfile';

export interface DayZProfile {
  name: string;
  /** `main` = the Windows account's profile in Documents\DayZ. */
  location: 'main' | 'other';
  dir: string;
  /** Has keybinds/control presets of its own. */
  hasKeybinds: boolean;
  /** Unix ms of the newest profile file. */
  lastModified: number;
}

/** Profile name a file belongs to, or null when it is not a per-profile file. */
export function profileNameOf(fileName: string): string | null {
  for (const suffix of [SETTINGS_SUFFIX, CORE_SUFFIX, PRESET_SUFFIX]) {
    if (fileName.length > suffix.length && fileName.toLowerCase().endsWith(suffix.toLowerCase())) {
      return fileName.slice(0, -suffix.length);
    }
  }
  return null;
}

/**
 * Whether a name can be used for `-name=` and as a folder name: 1–32 characters, no path
 * separators, no characters Windows forbids in file names, no leading/trailing spaces or dots.
 */
export function isValidProfileName(name: string): boolean {
  if (name.length === 0 || name.length > 32) return false;
  if (name !== name.trim() || name.endsWith('.')) return false;
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name)) return false;
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) return false;
  return true;
}

function profilesIn(dir: string, location: DayZProfile['location']): DayZProfile[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const byName = new Map<string, DayZProfile>();
  for (const file of entries) {
    const name = profileNameOf(file);
    if (!name) continue;
    let mtime = 0;
    try {
      mtime = statSync(path.join(dir, file)).mtimeMs;
    } catch {
      continue;
    }
    const key = name.toLowerCase();
    const profile = byName.get(key) ?? { name, location, dir, hasKeybinds: false, lastModified: 0 };
    if (file.toLowerCase().endsWith(PRESET_SUFFIX.toLowerCase()) || file.toLowerCase().endsWith(CORE_SUFFIX.toLowerCase())) {
      profile.hasKeybinds = true;
    }
    profile.lastModified = Math.max(profile.lastModified, mtime);
    byName.set(key, profile);
  }
  return [...byName.values()];
}

/** All profiles under the given Documents folder, most recently used first. */
export function listDayZProfiles(documentsDir: string): DayZProfile[] {
  const main = profilesIn(path.join(documentsDir, MAIN_PROFILE_DIR), 'main');
  const others: DayZProfile[] = [];
  const otherRoot = path.join(documentsDir, OTHER_PROFILES_DIR);
  let folders: string[] = [];
  try {
    folders = readdirSync(otherRoot);
  } catch {
    folders = [];
  }
  for (const folder of folders) {
    // A folder only counts when it holds the profile named like the folder.
    const found = profilesIn(path.join(otherRoot, folder), 'other').find((p) => p.name.toLowerCase() === folder.toLowerCase());
    if (found) others.push(found);
  }
  const seen = new Set<string>();
  return [...main, ...others]
    .filter((p) => {
      const key = p.name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.lastModified - a.lastModified);
}

export function findDayZProfile(documentsDir: string, name: string): DayZProfile | null {
  return listDayZProfiles(documentsDir).find((p) => p.name.toLowerCase() === name.toLowerCase()) ?? null;
}

export type CloneProfileResult = { ok: true; profile: DayZProfile } | { ok: false; error: string };

/**
 * Copies a profile under a new name into `DayZ Other Profiles\<newName>`: keybinds, control
 * presets and game options. Nothing existing is overwritten.
 */
export function cloneDayZProfile(documentsDir: string, sourceName: string, newName: string): CloneProfileResult {
  if (!isValidProfileName(newName)) {
    return { ok: false, error: 'Use 1–32 characters without \\ / : * ? " < > | and no leading or trailing spaces.' };
  }
  const source = findDayZProfile(documentsDir, sourceName);
  if (!source) return { ok: false, error: `DayZ has no profile called "${sourceName}".` };
  if (findDayZProfile(documentsDir, newName)) return { ok: false, error: `A profile called "${newName}" already exists.` };

  const target = path.join(documentsDir, OTHER_PROFILES_DIR, newName);
  if (existsSync(target)) return { ok: false, error: `The folder "${target}" already exists.` };

  const copies: Array<[string, string]> = [];
  for (const suffix of [SETTINGS_SUFFIX, CORE_SUFFIX, PRESET_SUFFIX]) {
    const from = path.join(source.dir, `${source.name}${suffix}`);
    if (existsSync(from)) copies.push([from, path.join(target, `${newName}${suffix}`)]);
  }
  const vars = path.join(source.dir, VARS_FILE);
  if (existsSync(vars)) copies.push([vars, path.join(target, VARS_FILE)]);
  if (copies.length === 0) return { ok: false, error: `The profile "${source.name}" has no files to copy.` };

  try {
    mkdirSync(target, { recursive: true });
    for (const [from, to] of copies) copyFileSync(from, to);
    renamePlayerName(path.join(target, `${newName}${SETTINGS_SUFFIX}`), newName);
  } catch (err) {
    rmSync(target, { recursive: true, force: true });
    return { ok: false, error: `Copying failed: ${(err as Error).message}` };
  }
  const profile = findDayZProfile(documentsDir, newName);
  return profile ? { ok: true, profile } : { ok: false, error: 'The copy was written but DayZ would not find it.' };
}

/** Keeps the copied options file consistent with the new name (`playerName="…";`). */
function renamePlayerName(settingsFile: string, newName: string): void {
  if (!existsSync(settingsFile)) return;
  const content = readFileSync(settingsFile, 'latin1');
  const escaped = newName.replace(/"/g, '');
  const next = /playerName="[^"]*";/.test(content)
    ? content.replace(/playerName="[^"]*";/, `playerName="${escaped}";`)
    : content;
  if (next !== content) writeFileSync(settingsFile, next, 'latin1');
}
