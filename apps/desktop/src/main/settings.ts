import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { SavedServer, Settings, SettingsPatch } from '../shared/ipc';

const savedServer = z.object({
  host: z.string().min(1).max(253),
  port: z.number().int().min(1).max(65535),
  queryPort: z.number().int().min(1).max(65535).optional(),
  name: z.string().max(256).optional(),
  lastJoined: z.number().optional(),
});

const settingsSchema = z.object({
  steamPath: z.string().nullable().default(null),
  dayzPath: z.string().nullable().default(null),
  profileName: z.string().max(64).default(''),
  extraArgs: z.string().max(1000).default(''),
  windowed: z.boolean().default(false),
  notes: z.record(z.string().max(300), z.string().max(500)).default({}),
  emptyWorld: z.boolean().default(false),
  favorites: z.array(savedServer).max(500).default([]),
  recent: z.array(savedServer).max(50).default([]),
});

const MAX_RECENT = 20;

export const serverKey = (s: Pick<SavedServer, 'host' | 'port'>): string => `${s.host}:${s.port}`;

/** Settings persisted as JSON in the user data folder, validated on every load. */
export class SettingsStore {
  private readonly file: string;
  private data: Settings;

  constructor(dir: string) {
    this.file = path.join(dir, 'settings.json');
    this.data = this.load();
  }

  get(): Settings {
    return structuredClone(this.data);
  }

  update(patch: SettingsPatch): Settings {
    this.data = settingsSchema.parse({ ...this.data, ...patch });
    this.save();
    return this.get();
  }

  toggleFavorite(server: SavedServer): Settings {
    const key = serverKey(server);
    const exists = this.data.favorites.some((f) => serverKey(f) === key);
    const favorites = exists
      ? this.data.favorites.filter((f) => serverKey(f) !== key)
      : [...this.data.favorites, savedServer.parse(server)];
    this.data = { ...this.data, favorites };
    this.save();
    return this.get();
  }

  rememberJoin(server: SavedServer): void {
    const entry = savedServer.parse({ ...server, lastJoined: Date.now() });
    const key = serverKey(entry);
    this.data = {
      ...this.data,
      recent: [entry, ...this.data.recent.filter((r) => serverKey(r) !== key)].slice(0, MAX_RECENT),
      favorites: this.data.favorites.map((f) => (serverKey(f) === key ? { ...f, name: entry.name ?? f.name, lastJoined: entry.lastJoined } : f)),
    };
    this.save();
  }

  /** Personal note for a server; empty text removes it. At most 500 notes are kept. */
  removeRecent(address: string): Settings {
    this.data = { ...this.data, recent: this.data.recent.filter((r) => serverKey(r) !== address) };
    this.save();
    return this.get();
  }

  setNote(address: string, text: string): Settings {
    const notes = { ...this.data.notes };
    const trimmed = text.trim().slice(0, 500);
    if (trimmed) notes[address] = trimmed;
    else delete notes[address];
    const keys = Object.keys(notes);
    if (keys.length > 500) for (const k of keys.slice(0, keys.length - 500)) delete notes[k];
    this.data = { ...this.data, notes };
    this.save();
    return this.get();
  }

  private load(): Settings {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch (err) {
      // No file yet (first start) is normal; an unreadable one is kept for the player.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') this.keepBrokenCopy();
      return settingsSchema.parse({});
    }
    const parsed = settingsSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
    // One bad entry must not cost the player all favourites: keep everything that is valid.
    this.keepBrokenCopy();
    return salvageSettings(raw);
  }

  /** Copies a settings file that could not be read completely to settings.broken.json. */
  private keepBrokenCopy(): void {
    try {
      copyFileSync(this.file, path.join(path.dirname(this.file), 'settings.broken.json'));
    } catch {
      // nothing to keep
    }
  }

  private save(): void {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    renameSync(tmp, this.file);
  }

  /**
   * Merges servers from another launcher (DZSA import). Existing entries win; recent
   * servers are merged by last-join time and capped like normal history.
   * Returns how many entries were actually new.
   */
  importServers(favorites: SavedServer[], recent: SavedServer[]): { favorites: number; recent: number } {
    const favKeys = new Set(this.data.favorites.map(serverKey));
    const newFavs = favorites.map((f) => savedServer.parse(f)).filter((f) => !favKeys.has(serverKey(f)) && favKeys.add(serverKey(f)));
    const recentKeys = new Set(this.data.recent.map(serverKey));
    const newRecent = recent.map((r) => savedServer.parse(r)).filter((r) => !recentKeys.has(serverKey(r)) && recentKeys.add(serverKey(r)));
    this.data = {
      ...this.data,
      favorites: [...this.data.favorites, ...newFavs].slice(0, 500),
      recent: [...this.data.recent, ...newRecent].sort((a, b) => (b.lastJoined ?? 0) - (a.lastJoined ?? 0)).slice(0, MAX_RECENT),
    };
    this.save();
    return { favorites: newFavs.length, recent: newRecent.filter((r) => this.data.recent.includes(r)).length };
  }
}

/**
 * Rebuilds settings from a file that does not pass the schema as a whole: every field and
 * every saved server or note that is valid on its own is kept, the rest falls back to defaults.
 */
export function salvageSettings(raw: unknown): Settings {
  const input = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(settingsSchema.shape)) {
    const value = input[key];
    if (key === 'favorites' || key === 'recent') {
      const list = Array.isArray(value) ? value : [];
      out[key] = list.flatMap((entry) => {
        const r = savedServer.safeParse(entry);
        return r.success ? [r.data] : [];
      }).slice(0, key === 'favorites' ? 500 : 50);
    } else if (key === 'notes') {
      const notes: Record<string, string> = {};
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        for (const [address, text] of Object.entries(value)) {
          if (address.length <= 300 && typeof text === 'string') notes[address] = text.slice(0, 500);
        }
      }
      out[key] = notes;
    } else {
      const r = field.safeParse(value);
      if (r.success) out[key] = r.data;
    }
  }
  return settingsSchema.parse(out);
}

export const schemas = { savedServer };
