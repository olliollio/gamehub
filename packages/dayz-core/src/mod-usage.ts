import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isWorkshopId } from './constants.js';
import type { Logger } from './logger.js';
import { silentLogger } from './logger.js';

export interface ModUsage {
  /** Unix ms of the last join that loaded this mod. */
  lastUsed: number;
  joins: number;
}

export interface ServerModRecord {
  name: string | null;
  mods: string[];
  /** Unix ms of the last join. */
  lastJoined: number;
}

interface UsageFile {
  version: 1;
  /** Unix ms when GameHub started recording; earlier use is unknown. */
  since: number;
  mods: Record<string, ModUsage>;
  servers: Record<string, ServerModRecord>;
}

const MAX_SERVERS = 200;

/**
 * Remembers which mods were loaded when, and which servers needed them. Only joins through
 * GameHub are seen, so "never used" means "not used through GameHub since `since`".
 */
export class ModUsageStore {
  private data: UsageFile;
  private readonly log: Logger;

  constructor(
    private readonly file: string | null,
    private readonly now: () => number = Date.now,
    logger?: Logger,
  ) {
    this.log = logger ?? silentLogger;
    this.data = this.load();
  }

  get since(): number {
    return this.data.since;
  }

  recordJoin(serverKey: string, serverName: string | null, modIds: string[]): void {
    const now = this.now();
    const mods = [...new Set(modIds.filter(isWorkshopId))];
    for (const id of mods) {
      const prev = this.data.mods[id];
      this.data.mods[id] = { lastUsed: now, joins: (prev?.joins ?? 0) + 1 };
    }
    this.data.servers[serverKey] = { name: serverName, mods, lastJoined: now };
    const keys = Object.keys(this.data.servers);
    if (keys.length > MAX_SERVERS) {
      keys
        .sort((a, b) => this.data.servers[a]!.lastJoined - this.data.servers[b]!.lastJoined)
        .slice(0, keys.length - MAX_SERVERS)
        .forEach((k) => delete this.data.servers[k]);
    }
    this.save();
  }

  /** Remembers a server's mod list without counting it as a join (e.g. after looking it up). */
  rememberServerMods(serverKey: string, serverName: string | null, modIds: string[]): void {
    const prev = this.data.servers[serverKey];
    const mods = [...new Set(modIds.filter(isWorkshopId))];
    if (prev && prev.mods.length === mods.length && prev.mods.every((m, i) => m === mods[i])) return;
    this.data.servers[serverKey] = { name: serverName ?? prev?.name ?? null, mods, lastJoined: prev?.lastJoined ?? 0 };
    this.save();
  }

  usage(workshopId: string): ModUsage | null {
    return this.data.mods[workshopId] ?? null;
  }

  server(serverKey: string): ServerModRecord | null {
    return this.data.servers[serverKey] ?? null;
  }

  /** Servers (by key) whose last known mod list contains the mod. */
  serversUsing(workshopId: string): string[] {
    return Object.entries(this.data.servers)
      .filter(([, s]) => s.mods.includes(workshopId))
      .sort(([, a], [, b]) => b.lastJoined - a.lastJoined)
      .map(([key]) => key);
  }

  forgetMods(workshopIds: string[]): void {
    for (const id of workshopIds) delete this.data.mods[id];
    this.save();
  }

  private load(): UsageFile {
    const empty: UsageFile = { version: 1, since: this.now(), mods: {}, servers: {} };
    if (!this.file) return empty;
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<UsageFile>;
      if (parsed?.version !== 1 || typeof parsed.since !== 'number') return empty;
      return { version: 1, since: parsed.since, mods: sanitizeMods(parsed.mods), servers: sanitizeServers(parsed.servers) };
    } catch {
      return empty;
    }
  }

  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.data));
      renameSync(tmp, this.file);
    } catch (err) {
      this.log.warn('[ModUsage] could not save:', (err as Error).message);
    }
  }
}

function sanitizeMods(raw: unknown): Record<string, ModUsage> {
  const out: Record<string, ModUsage> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const u = v as Partial<ModUsage> | null;
    if (isWorkshopId(id) && u && typeof u.lastUsed === 'number' && typeof u.joins === 'number') {
      out[id] = { lastUsed: u.lastUsed, joins: u.joins };
    }
  }
  return out;
}

function sanitizeServers(raw: unknown): Record<string, ServerModRecord> {
  const out: Record<string, ServerModRecord> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    const s = v as Partial<ServerModRecord> | null;
    if (!s || !Array.isArray(s.mods) || typeof s.lastJoined !== 'number') continue;
    out[key] = {
      name: typeof s.name === 'string' ? s.name : null,
      mods: s.mods.filter((m): m is string => typeof m === 'string' && isWorkshopId(m)),
      lastJoined: s.lastJoined,
    };
  }
  return out;
}
