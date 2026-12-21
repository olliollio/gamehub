import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { findSuspicious, judgePlayers, parseServerKeywords, requiredDlcs, type PublicServer, type ServerListResponse, type ServerRegion } from '@gamehub/dayz-core';
import { parsePzKeywords, parseRustTags, parseSevenDaysTags, sevenDaysVersion, type GameServer, type GameServerListResponse } from '@gamehub/games';
import type { SteamServerEntry } from './steam-list.js';
import { DiscordDirectory, type InviteState } from './discord.js';
import type { ModReport } from './reports.js';

export interface ModListState {
  ids: string[];
  incomplete: boolean;
  checkedAt: number;
  /** Who read it: the service's own crawler, the seed script, or players' apps (absent = crawler). */
  source?: ModListSource;
}

export type ModListSource = 'crawl' | 'seed' | 'player';

/** What became of one reported mod list (see {@link ServerStore.reportMods}). */
export type ReportOutcome = 'accepted' | 'confirmed' | 'pending' | 'rejected' | 'unknown';

/**
 * A single player's list may replace one nobody has confirmed for this long. Sooner, a different
 * list needs a second reporter (or the seed script): one person alone cannot overwrite fresh data.
 */
export const PLAYER_REPLACE_AFTER_MS = 6 * 3_600_000;
/** A different list waiting for a second reporter is forgotten after this. */
const PENDING_TTL_MS = 24 * 3_600_000;

interface PendingList {
  report: ModReport;
  fingerprint: string;
  reporters: Set<string>;
  firstAt: number;
}

const fingerprint = (ids: string[], incomplete: boolean): string => `${incomplete ? '!' : ''}${ids.join(',')}`;

export interface ServerRecord extends SteamServerEntry {
  lastSeen: number;
  lastPopulated: number;
  mods: ModListState | null;
  /** Consecutive failed crawl attempts; used for back-off. */
  crawlFailures: number;
  lastCrawlAttempt: number;
  /** From the crawler's A2S_INFO; null/absent until known (older snapshots lack it). */
  password?: boolean | null;
  /** Bot check from A2S_PLAYER session lengths: reason, or null when the players look real. */
  bots?: { reason: string | null; checkedAt: number } | null;
}

export interface Snapshot {
  version: 1;
  servers: ServerRecord[];
  modNames: Record<string, string>;
  /** Workshop download sizes with when they were read (absent in older snapshots). */
  modSizes?: Record<string, ModSize>;
  /** Discord invites with what Discord said about them. */
  discordInvites?: Record<string, InviteState>;
}

export interface ModSize {
  bytes: number;
  checkedAt: number;
  /** Discord invites in the Workshop description; absent when read before this existed. */
  discord?: string[];
}

/** What one Workshop details lookup tells the store about a mod. */
export interface ModDetails {
  bytes: number | null;
  discord: string[];
  /** False when Steam does not know the item (removed or never existed); absent = not asked. */
  exists?: boolean;
}

export const serverKey = (ip: string, gamePort: number): string => `${ip}:${gamePort}`;

/**
 * In-memory server state with a JSON snapshot on disk. A few thousand servers fit
 * comfortably in memory; the snapshot only exists so restarts keep crawled mod lists.
 * Shared by all games; each game defines how a record is published.
 */
export abstract class BaseStore<P> {
  protected readonly servers = new Map<string, ServerRecord>();
  protected readonly modNames = new Map<string, string>();
  protected readonly modSizes = new Map<string, ModSize>();
  /** Workshop ids Steam answered "not found" for. Kept in memory; the next size round fills it again. */
  protected readonly unknownMods = new Set<string>();
  protected readonly discord: DiscordDirectory;
  protected cache: { body: Buffer; gzip: Buffer; etag: string; generatedAt: number } | null = null;
  /** Server region by IP (see geo.ts); none until the table is loaded. */
  protected regionOf: (ip: string) => ServerRegion | null = () => null;

  constructor(
    private readonly dataDir: string,
    private readonly retentionMs: number,
    protected readonly now: () => number = Date.now,
    /** Snapshot file name; one per game. */
    private readonly snapshotFile = 'state.json',
  ) {
    this.discord = new DiscordDirectory(now);
  }

  get size(): number {
    return this.servers.size;
  }

  /** Sets how a server's region is found; the next list carries the regions. */
  setRegionLookup(lookup: (ip: string) => ServerRegion | null): void {
    this.regionOf = lookup;
    this.cache = null;
  }

  /** Merges a fresh Steam list. Servers missing from it stay until the retention window passes. */
  applySteamList(entries: SteamServerEntry[]): void {
    const now = this.now();
    for (const e of entries) {
      const key = serverKey(e.ip, e.gamePort);
      const prev = this.servers.get(key);
      this.servers.set(key, {
        ...e,
        lastSeen: now,
        lastPopulated: e.players > 0 ? now : (prev?.lastPopulated ?? 0),
        mods: prev?.mods ?? null,
        crawlFailures: prev?.crawlFailures ?? 0,
        lastCrawlAttempt: prev?.lastCrawlAttempt ?? 0,
        password: prev?.password ?? null,
        bots: prev?.bots ?? null,
      });
    }
    const seen = new Set(entries.map((e) => serverKey(e.ip, e.gamePort)));
    for (const [key, rec] of this.servers) {
      if (seen.has(key)) continue;
      // Not in the populated list any more → currently empty (or offline).
      rec.players = 0;
      if (now - Math.max(rec.lastPopulated, rec.lastSeen) > this.retentionMs) this.servers.delete(key);
    }
    this.cache = null;
  }

  /** Servers whose mod list is missing or stale, most populated first, with back-off after failures. */
  dueForCrawl(ttlMs: number, max: number): ServerRecord[] {
    const now = this.now();
    return [...this.servers.values()]
      .filter((s) => {
        const backoff = Math.min(ttlMs * 2 ** s.crawlFailures, 24 * 3_600_000);
        if (s.crawlFailures > 0 && now - s.lastCrawlAttempt < backoff) return false;
        return !s.mods || now - s.mods.checkedAt > ttlMs;
      })
      .sort((a, b) => Number(!!a.mods) - Number(!!b.mods) || b.players - a.players)
      .slice(0, max);
  }

  /**
   * `password` is only overwritten when the crawl could read it (undefined/null keeps the old value).
   * `playerTimes`: A2S_PLAYER session lengths in seconds, when they were asked for and answered.
   */
  recordMods(
    key: string,
    mods: Array<{ workshopId: string; name: string }>,
    incomplete: boolean,
    password?: boolean | null,
    playerTimes?: number[] | null,
    source: ModListSource = 'crawl',
  ): void {
    const rec = this.servers.get(key);
    if (!rec) return;
    const now = this.now();
    if (typeof password === 'boolean') rec.password = password;
    if (playerTimes) rec.bots = { reason: judgePlayers(rec.players, playerTimes), checkedAt: now };
    rec.mods = { ids: mods.map((m) => m.workshopId), incomplete, checkedAt: now, source };
    rec.crawlFailures = 0;
    rec.lastCrawlAttempt = now;
    for (const m of mods) if (m.name) this.modNames.set(m.workshopId, m.name.slice(0, 200));
    this.cache = null;
  }

  /**
   * Mods used by listed servers whose size is unknown or older than `ttlMs`, unknown first.
   * Sizes change with mod updates, so they are read again now and then.
   */
  modsNeedingSize(ttlMs: number, limit: number): string[] {
    const now = this.now();
    const used = new Set<string>();
    for (const rec of this.servers.values()) for (const id of rec.mods?.ids ?? []) used.add(id);
    const unknown: string[] = [];
    const stale: Array<[string, number]> = [];
    for (const id of used) {
      const known = this.modSizes.get(id);
      if (!known || known.discord === undefined) unknown.push(id);
      else if (now - known.checkedAt > ttlMs) stale.push([id, known.checkedAt]);
    }
    stale.sort((a, b) => a[1] - b[1]);
    // Shuffled, so one id Steam rejects (HTTP 400 fails its whole chunk of 100) does not keep
    // the same 99 neighbours without a size round after round.
    for (let i = unknown.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [unknown[i], unknown[j]] = [unknown[j]!, unknown[i]!];
    }
    return [...unknown, ...stale.map(([id]) => id)].slice(0, limit);
  }

  recordModDetails(details: Map<string, ModDetails>): void {
    const now = this.now();
    for (const [id, d] of details) {
      if (d.exists === false) this.unknownMods.add(id);
      else if (d.exists) this.unknownMods.delete(id);
      const bytes = d.bytes !== null && Number.isFinite(d.bytes) && d.bytes >= 0 ? d.bytes : (this.modSizes.get(id)?.bytes ?? null);
      if (bytes === null) continue;
      this.modSizes.set(id, { bytes, checkedAt: now, discord: d.discord });
    }
    // A list only players reported, with a mod Steam does not know: most likely made up.
    // The server is asked again (players' apps, the seed script) instead of showing it.
    if (this.unknownMods.size > 0) {
      for (const rec of this.servers.values()) {
        if (rec.mods?.source === 'player' && rec.mods.ids.some((id) => this.unknownMods.has(id))) rec.mods = null;
      }
    }
    if (details.size > 0) this.cache = null;
  }

  /** How many listed servers use each mod. */
  protected modUsage(): Map<string, number> {
    const usage = new Map<string, number>();
    for (const rec of this.servers.values()) for (const id of rec.mods?.ids ?? []) usage.set(id, (usage.get(id) ?? 0) + 1);
    return usage;
  }

  protected serverMods(rec: ServerRecord, usage: Map<string, number>) {
    return (rec.mods?.ids ?? []).map((id) => ({ users: usage.get(id) ?? 0, title: this.modNames.get(id) ?? null, discord: this.modSizes.get(id)?.discord }));
  }

  /** Invite codes Discord should be asked about next (server names, server-specific mods). */
  discordInvitesDue(limit: number): string[] {
    const usage = this.modUsage();
    const codes: string[] = [];
    // Busy servers first: their players are the ones who look for the Discord.
    const byPlayers = [...this.servers.values()].sort((a, b) => b.players - a.players);
    for (const rec of byPlayers) codes.push(...this.discord.candidates(rec.name, this.serverMods(rec, usage)));
    return this.discord.due(codes, limit);
  }

  recordDiscordInvite(code: string, name: string | null, valid: boolean): void {
    this.discord.record(code, name, valid);
    this.cache = null;
  }

  recordCrawlFailure(key: string): void {
    const rec = this.servers.get(key);
    if (!rec) return;
    rec.crawlFailures++;
    rec.lastCrawlAttempt = this.now();
  }

  abstract toPublic(rec: ServerRecord): P;

  /** Response body of the list endpoint. */
  protected abstract payload(generatedAt: number, sorted: ServerRecord[]): unknown;

  /** Serialised list response, cached until the data changes. */
  listResponse(): { body: Buffer; gzip: Buffer; etag: string; generatedAt: number } {
    if (this.cache) return this.cache;
    const generatedAt = this.now();
    const sorted = [...this.servers.values()].sort((a, b) => b.players - a.players);
    const body = Buffer.from(JSON.stringify(this.payload(generatedAt, sorted)));
    const etag = `"${createHash('sha1').update(body).digest('base64url')}"`;
    this.cache = { body, gzip: gzipSync(body), etag, generatedAt };
    return this.cache;
  }

  getPublic(address: string): P | null {
    const rec = this.servers.get(address);
    return rec ? this.toPublic(rec) : null;
  }

  stats() {
    const all = [...this.servers.values()];
    return {
      servers: all.length,
      populated: all.filter((s) => s.players > 0).length,
      players: all.reduce((sum, s) => sum + s.players, 0),
      withModList: all.filter((s) => s.mods).length,
      modNames: this.modNames.size,
      modSizes: this.modSizes.size,
      discordInvites: this.discord.size,
    };
  }

  /** Everything needed to pick up after a restart (servers, crawled mod lists, mod names). */
  snapshot(): Snapshot {
    return { version: 1, servers: [...this.servers.values()], modNames: Object.fromEntries(this.modNames), modSizes: Object.fromEntries(this.modSizes), discordInvites: this.discord.snapshot() };
  }

  /** Loads a snapshot from {@link snapshot}; anything unexpected is ignored. */
  restore(snapshot: unknown): void {
    const s = snapshot as Partial<Snapshot> | null;
    if (!s || s.version !== 1 || !Array.isArray(s.servers)) return;
    for (const rec of s.servers) this.servers.set(serverKey(rec.ip, rec.gamePort), rec);
    for (const [id, name] of Object.entries(s.modNames ?? {})) this.modNames.set(id, name);
    this.discord.restore(s.discordInvites);
    for (const [id, size] of Object.entries(s.modSizes ?? {})) {
      if (size && typeof size.bytes === 'number' && typeof size.checkedAt === 'number') this.modSizes.set(id, size);
    }
    this.cache = null;
  }

  /** File snapshot in the data folder (used when no database is configured). */
  save(): void {
    mkdirSync(this.dataDir, { recursive: true });
    const file = path.join(this.dataDir, this.snapshotFile);
    writeFileSync(`${file}.tmp`, JSON.stringify(this.snapshot()));
    renameSync(`${file}.tmp`, file);
  }

  load(): void {
    try {
      this.restore(JSON.parse(readFileSync(path.join(this.dataDir, this.snapshotFile), 'utf8')));
    } catch {
      // first start or unreadable snapshot – start empty
    }
  }
}

/** DayZ: servers with crawled mod lists. Snapshot file name kept from the first version. */
export class ServerStore extends BaseStore<PublicServer> {
  /** Fake-server reasons of the last list build (they compare servers with each other). */
  private suspects: Map<string, string[]> | null = null;
  /** Reported lists that differ from the published one, until they are confirmed (memory only). */
  private readonly pending = new Map<string, PendingList>();

  override applySteamList(entries: SteamServerEntry[]): void {
    super.applySteamList(entries);
    this.suspects = null;
    const now = this.now();
    for (const [key, p] of this.pending) if (!this.servers.has(key) || now - p.firstAt > PENDING_TTL_MS) this.pending.delete(key);
  }

  /**
   * A mod list read by a player's app (or, with `trusted`, by the seed script).
   *
   * - The seed script is believed as it is.
   * - A report that matches the published list confirms it (it counts as fresh again).
   * - A different list is published when a second network reports the same, or right away when
   *   the server had no list yet (or none confirmed for {@link PLAYER_REPLACE_AFTER_MS}) and the
   *   report is plausible: mods only where Steam's list marks the server as modded, and only
   *   Workshop items Steam knows.
   * Bot checks and passwords from players are not taken over a known value; both are easy to fake.
   */
  reportMods(report: ModReport, reporter: { id: string; trusted: boolean }): ReportOutcome {
    const key = report.address;
    const rec = this.servers.get(key);
    if (!rec) return 'unknown';
    if (rec.queryPort !== report.queryPort) return 'rejected';
    const ids = report.mods.map((m) => m.workshopId);
    if (reporter.trusted) {
      this.pending.delete(key);
      this.recordMods(key, report.mods, report.incomplete, report.passwordProtected, report.playerTimes, 'seed');
      return 'accepted';
    }
    const now = this.now();
    const current = rec.mods;
    const print = fingerprint(ids, report.incomplete);
    if (current && fingerprint(current.ids, current.incomplete) === print) {
      current.checkedAt = now;
      if (rec.password == null && typeof report.passwordProtected === 'boolean') rec.password = report.passwordProtected;
      this.pending.delete(key);
      this.cache = null;
      return 'confirmed';
    }
    let pending = this.pending.get(key);
    if (!pending || pending.fingerprint !== print || now - pending.firstAt > PENDING_TTL_MS) {
      pending = { report, fingerprint: print, reporters: new Set(), firstAt: now };
      this.pending.set(key, pending);
    }
    pending.reporters.add(reporter.id);
    pending.report = report;
    const plausible = ids.length > 0 === parseServerKeywords(rec.keywords).modded && !ids.some((id) => this.unknownMods.has(id));
    const open = !current || now - current.checkedAt > PLAYER_REPLACE_AFTER_MS;
    if (pending.reporters.size < 2 && !(plausible && open)) return 'pending';
    this.pending.delete(key);
    // The password flag only fills a gap or comes with a confirmed change of the list.
    const password = rec.password == null || pending.reporters.size >= 2 ? report.passwordProtected : null;
    this.recordMods(key, report.mods, report.incomplete, password, null, 'player');
    return 'accepted';
  }

  override recordMods(...args: Parameters<BaseStore<PublicServer>['recordMods']>): void {
    super.recordMods(...args);
    this.suspects = null;
  }

  private suspectMap(): Map<string, string[]> {
    if (!this.suspects) {
      // Bot checks older than a day are dropped: the server may have cleaned up since.
      const fresh = this.now() - 86_400_000;
      this.suspects = findSuspicious(
        [...this.servers.values()].map((rec) => ({
          address: serverKey(rec.ip, rec.gamePort),
          ip: rec.ip,
          name: rec.name,
          players: rec.players,
          maxPlayers: rec.maxPlayers,
          keywords: rec.keywords,
          bots: rec.bots && rec.bots.checkedAt > fresh ? rec.bots.reason : null,
        })),
      );
    }
    return this.suspects;
  }

  toPublic(rec: ServerRecord, usage: Map<string, number> = this.modUsage(), suspects = this.suspectMap()): PublicServer {
    const k = parseServerKeywords(rec.keywords);
    const suspect = suspects.get(serverKey(rec.ip, rec.gamePort));
    const dlcs = requiredDlcs(rec.keywords);
    const region = this.regionOf(rec.ip);
    return {
      address: serverKey(rec.ip, rec.gamePort),
      queryPort: rec.queryPort,
      name: rec.name,
      map: rec.map,
      players: rec.players,
      maxPlayers: rec.maxPlayers,
      queue: k.queue,
      version: rec.version,
      perspective: k.perspective,
      gameTime: k.gameTime,
      battlEye: k.battlEye,
      modded: k.modded || (rec.mods?.ids.length ?? 0) > 0,
      modIds: rec.mods?.ids ?? null,
      modsIncomplete: rec.mods?.incomplete ?? false,
      modsCheckedAt: rec.mods?.checkedAt ?? null,
      lastPopulated: rec.lastPopulated,
      passwordProtected: rec.password ?? null,
      discord: this.discord.pick(rec.name, this.serverMods(rec, usage)),
      ...(suspect ? { suspect } : {}),
      ...(dlcs.length ? { dlcs } : {}),
      ...(region ? { region } : {}),
    };
  }

  protected payload(generatedAt: number, sorted: ServerRecord[]): ServerListResponse {
    const usage = this.modUsage();
    this.suspects = null;
    const suspects = this.suspectMap();
    const servers = sorted.map((s) => this.toPublic(s, usage, suspects));
    const used = new Set(servers.flatMap((s) => s.modIds ?? []));
    const modNames: Record<string, string> = {};
    const modSizes: Record<string, number> = {};
    for (const id of used) {
      const name = this.modNames.get(id);
      if (name) modNames[id] = name;
      const size = this.modSizes.get(id);
      if (size) modSizes[id] = size.bytes;
    }
    const payload: ServerListResponse = { generatedAt, servers, modNames, modSizes };
    return payload;
  }

}

/** Rust: no client mods; server settings come from Steam tags (wipe, team limit, rate …). */
export class RustStore extends BaseStore<GameServer> {
  toPublic(rec: ServerRecord): GameServer {
    const region = this.regionOf(rec.ip);
    return {
      address: serverKey(rec.ip, rec.gamePort),
      queryPort: rec.queryPort,
      name: rec.name,
      map: rec.map,
      players: rec.players,
      maxPlayers: rec.maxPlayers,
      version: rec.version,
      lastPopulated: rec.lastPopulated,
      rust: parseRustTags(rec.keywords, rec.name),
      ...(region ? { region } : {}),
    };
  }

  protected payload(generatedAt: number, sorted: ServerRecord[]): GameServerListResponse {
    return { game: 'rust', generatedAt, servers: sorted.map((s) => this.toPublic(s)) };
  }
}

/** 7 Days to Die: the settings come from the Steam list's `gametype` (see packages/games/src/sevendays.ts). */
export class SevenDaysStore extends BaseStore<GameServer> {
  toPublic(rec: ServerRecord): GameServer {
    const region = this.regionOf(rec.ip);
    return {
      address: serverKey(rec.ip, rec.gamePort),
      queryPort: rec.queryPort,
      name: rec.name,
      map: rec.map,
      players: rec.players,
      maxPlayers: rec.maxPlayers,
      version: sevenDaysVersion(rec.version),
      lastPopulated: rec.lastPopulated,
      sevenDays: parseSevenDaysTags(rec.keywords, rec.gamePort, rec.maxPlayers),
      ...(region ? { region } : {}),
    };
  }

  protected payload(generatedAt: number, sorted: ServerRecord[]): GameServerListResponse {
    return { game: '7dtd', generatedAt, servers: sorted.map((s) => this.toPublic(s)) };
  }
}

/**
 * Project Zomboid: public dedicated servers only. Steam also lists friends' games and games run from
 * a player's own game (tagged hidden / hosted, most of the 17,000 listings); those are left out.
 * Flags and the real build come from the `gametype` words (see packages/games/src/pz.ts).
 */
export class PzStore extends BaseStore<GameServer> {
  override applySteamList(entries: SteamServerEntry[]): void {
    super.applySteamList(entries.filter((e) => !parsePzKeywords(e.keywords).leftOut));
  }

  toPublic(rec: ServerRecord): GameServer {
    const k = parsePzKeywords(rec.keywords);
    const region = this.regionOf(rec.ip);
    return {
      address: serverKey(rec.ip, rec.gamePort),
      queryPort: rec.queryPort,
      name: rec.name,
      map: rec.map,
      players: rec.players,
      maxPlayers: rec.maxPlayers,
      version: k.build ?? rec.version,
      lastPopulated: rec.lastPopulated,
      pz: { pvp: k.pvp, modded: k.modded, whitelist: k.whitelist, password: null },
      ...(region ? { region } : {}),
    };
  }

  protected payload(generatedAt: number, sorted: ServerRecord[]): GameServerListResponse {
    return { game: 'pz', generatedAt, servers: sorted.map((s) => this.toPublic(s)) };
  }
}
