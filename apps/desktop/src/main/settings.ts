import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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

  private load(): Settings {
    try {
      return settingsSchema.parse(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch {
      return settingsSchema.parse({});
    }
  }

  private save(): void {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    renameSync(tmp, this.file);
  }
}

export const schemas = { savedServer };
