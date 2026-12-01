import { readFile } from 'node:fs/promises';
import path from 'node:path';

export interface ReleaseInfo {
  version: string;
  /** Installer file name inside the update folder. */
  file: string;
  /** Path the installer is served at, e.g. `/updates/win/GameHub-Setup-0.2.0.exe`. */
  url: string;
  sha512: string | null;
  releaseDate: string | null;
}

/**
 * Reads the few top-level fields GameHub needs from electron-builder's latest.yml.
 * The file is simple `key: value` YAML; nested `files:` entries are indented and skipped.
 */
export function parseLatestYml(text: string): Omit<ReleaseInfo, 'url'> | null {
  const top: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (m && m[2] !== '') top[m[1]!] = m[2]!.trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  const version = top['version'];
  const file = top['path'];
  // Only plain installer names: the value ends up in a redirect.
  if (!version || !/^[\w.+-]+$/.test(version) || !file || !/^[\w. +-]+\.exe$/.test(file)) return null;
  return { version, file, sha512: top['sha512'] ?? null, releaseDate: top['releaseDate'] ?? null };
}

/**
 * Reads the Tauri updater's latest.json (written by apps/desktop-tauri/scripts/prepare-release.mjs).
 * The installer address is a full URL; only its file name is used, so the download stays on this server.
 */
export function parseLatestJson(text: string): Omit<ReleaseInfo, 'url'> | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const r = (raw && typeof raw === 'object' ? raw : {}) as { version?: unknown; pub_date?: unknown; platforms?: Record<string, { url?: unknown }> };
  const version = typeof r.version === 'string' ? r.version : '';
  const url = r.platforms?.['windows-x86_64']?.url;
  let file = '';
  try {
    file = typeof url === 'string' ? decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '') : '';
  } catch {
    return null;
  }
  if (!/^[\w.+-]+$/.test(version) || !/^[\w. +-]+\.exe$/.test(file)) return null;
  return { version, file, sha512: null, releaseDate: typeof r.pub_date === 'string' ? r.pub_date : null };
}

/**
 * Latest Windows release from `<updatesDir>/win/`: the Tauri app's latest.json, or the Electron
 * app's latest.yml while that one is still shipped. Re-read at most every 30 s.
 */
export class ReleaseReader {
  private cached: { at: number; info: ReleaseInfo | null } | null = null;

  constructor(
    private readonly updatesDir: string | null,
    private readonly now: () => number = Date.now,
  ) {}

  async latest(): Promise<ReleaseInfo | null> {
    if (!this.updatesDir) return null;
    if (this.cached && this.now() - this.cached.at < 30_000) return this.cached.info;
    let info: ReleaseInfo | null = null;
    const read = (file: string) => readFile(path.join(this.updatesDir!, 'win', file), 'utf8').catch(() => null);
    const json = await read('latest.json');
    const parsed = json !== null ? parseLatestJson(json) : await read('latest.yml').then((yml) => (yml !== null ? parseLatestYml(yml) : null));
    if (parsed) info = { ...parsed, url: `/updates/win/${encodeURIComponent(parsed.file)}` };
    this.cached = { at: this.now(), info };
    return info;
  }
}
