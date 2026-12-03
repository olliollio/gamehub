import { app, dialog, shell, type BrowserWindow } from 'electron';
import type log from 'electron-log';
import {
  ModUpdateChecker,
  fetchPublishedFileDetails,
  findDayZPath,
  findSteamPath,
  getLocalDayZBuild,
  isSteamDir,
  isValidHost,
  isValidPort,
  IcmpPinger,
  isDayZRunning,
  isWorkshopId,
  isVersionMismatch,
  launchDayZ,
  readDayZVersion,
  libraryPaths,
  matchRequiredMods,
  queryDayZServer,
  parseServerKeywords,
  queryInfo,
  installedModsFingerprint,
  scanInstalledMods,
  type InstalledModScan,
} from '@gamehub/dayz-core';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type {
  LocalServer,
  ProfilesView,
  SetupStatus,
  DownloadQueueAction,
  DownloadQueueView,
  ModCheckResult,
  ModOverview,
  BrowseList,
  BrowseServer,
  PingSnapshot,
  PingStatus,
  DownloadProgress,
  DownloadEstimate,
  EnvironmentStatus,
  GameStatus,
  InstalledModsReport,
  JoinRequest,
  Result,
  SavedServer,
  ServerDetails,
  ServerSummary,
  Settings,
  SettingsPatch,
} from '../shared/ipc';
import type { SettingsStore } from './settings';
import { SteamWorkshop } from './steam-workshop';
import { ServerListClient, apiBaseUrl, explainListFailure, missingBytes, toBrowseList } from './server-list';
import { PingSweeper } from './ping-sweeper';
import { ModManager } from './mod-manager';
import { PlaySetup } from './play-setup';

const DEFAULT_GAME_PORT = 2302;
/** A scan is reused without any disk access for this long. */
const SCAN_TTL_MS = 60_000;
/** After this a scan is redone even when the change marker looks the same. */
const SCAN_MAX_AGE_MS = 5 * 60_000;
/** How often GameHub looks whether DayZ runs (a local process list, no network). */
const GAME_WATCH_MS = 15_000;
/** How long after a launch a new start is refused while DayZ has not shown up yet. */
const LAUNCH_GRACE_MS = 90_000;

export function parseAddress(address: string): { host: string; port: number } | null {
  const trimmed = address.trim();
  const match = trimmed.match(/^([^:\s]+)(?::(\d{1,5}))?$/);
  if (!match) return null;
  const host = match[1]!;
  const port = match[2] ? Number(match[2]) : DEFAULT_GAME_PORT;
  return isValidHost(host) && isValidPort(port) ? { host, port } : null;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i]!);
      }
    }),
  );
  return results;
}

/** All app logic behind the IPC API. Kept free of IPC details so it can be tested. */
export class GameHubService {
  private readonly workshop: SteamWorkshop;
  private readonly updates: ModUpdateChecker;
  private readonly serverList = new ServerListClient();
  private readonly pinger: PingSweeper;
  private readonly icmp = new IcmpPinger();
  private lastBrowse: BrowseList | null = null;
  /** Set while a launch is in progress or DayZ was started recently; blocks double starts. */
  private launchStartedAt = 0;
  private launching = false;
  /** DayZ runs (or GameHub is starting it): background network work pauses meanwhile. */
  private playing = false;
  private gameWatch: NodeJS.Timeout | null = null;
  private readonly playingListeners: Array<(playing: boolean) => void> = [];
  private scanCache: { at: number; steamPath: string | null; fingerprint: string; scan: InstalledModScan } | null = null;
  private readonly mods: ModManager;
  private readonly setup: PlaySetup;

  constructor(
    private readonly settings: SettingsStore,
    private readonly logger: typeof log,
    private readonly getWindow: () => BrowserWindow | null,
  ) {
    this.workshop = new SteamWorkshop(logger);
    this.pinger = new PingSweeper(logger, this.icmp);
    this.updates = new ModUpdateChecker({ stampsPath: path.join(app.getPath('userData'), 'mod-update-stamps.json'), logger });
    this.mods = new ModManager({
      workshop: this.workshop,
      updates: this.updates,
      logger,
      userDataDir: app.getPath('userData'),
      scan: (force) => this.scan(force),
      invalidateScan: () => {
        this.scanCache = null;
      },
      libraries: () => this.libraries(),
      settings: () => this.settings.get(),
    });
    this.setup = new PlaySetup({ logger, workshop: this.workshop, settings: () => this.settings.get() });
  }

  /** Fills in Steam and DayZ paths on first start. */
  initialise(): void {
    const s = this.settings.get();
    if (!s.steamPath || !s.dayzPath) this.detectPaths();
    this.workshop.init();
    // After the start-up rush (server list, pings): a quick speed test for the time hints,
    // only while no real mod download was measured yet.
    setTimeout(() => {
      if (!this.playing) void this.mods.speedTestIfNeeded();
    }, 8_000);
    void this.watchGame();
    this.gameWatch = setInterval(() => void this.watchGame(), GAME_WATCH_MS);
  }

  /** True while DayZ runs; nothing network-heavy happens then, so the game's ping stays clean. */
  get isPlaying(): boolean {
    return this.playing;
  }

  onPlayingChange(listener: (playing: boolean) => void): void {
    this.playingListeners.push(listener);
  }

  private async watchGame(): Promise<void> {
    const running = await isDayZRunning();
    const starting = this.launching || Date.now() - this.launchStartedAt < LAUNCH_GRACE_MS;
    this.setPlaying(running || starting);
  }

  private setPlaying(playing: boolean): void {
    if (playing === this.playing) return;
    this.playing = playing;
    if (playing) {
      this.pinger.pause();
    } else {
      this.pinger.resume();
      // A speed test skipped because the game ran at start-up gets its turn now.
      void this.mods.speedTestIfNeeded();
    }
    this.logger.info(playing ? '[GameMode] DayZ is running: pings, update checks and speed test paused' : '[GameMode] DayZ closed: background work resumes');
    for (const listener of this.playingListeners) listener(playing);
  }

  dispose(): void {
    if (this.gameWatch) clearInterval(this.gameWatch);
    this.icmp.dispose();
    this.mods.dispose();
  }

  async listServers(): Promise<Result<BrowseList>> {
    if (!apiBaseUrl()) {
      return { ok: false, error: 'The server browser is not available in this test version yet. Use Direct connect to join by address, or import your DZSA favourites in Settings.' };
    }
    try {
      const list = await this.serverList.fetch();
      const installed = new Set(this.scan().mods.map((m) => m.workshopId));
      this.lastBrowse = toBrowseList(list, installed);
      return { ok: true, value: this.lastBrowse };
    } catch (err) {
      this.logger.warn('[ServerList]', (err as Error).message, (err as { cause?: { code?: string } }).cause?.code ?? '');
      return { ok: false, error: await explainListFailure(err, 'DayZ') };
    }
  }

  /** Another game's list (e.g. Rust) becomes the one pings and refreshes work on. */
  rememberBrowse(list: BrowseList): void {
    this.lastBrowse = list;
  }

  startPingSweep(): void {
    if (this.lastBrowse) this.pinger.start(this.lastBrowse.servers);
  }

  getPings(since?: number): PingSnapshot {
    return this.pinger.snapshot(since);
  }

  getPingStatus(): PingStatus {
    return this.pinger.status();
  }

  async pingServer(address: string, queryPort: number): Promise<number | null> {
    const parsed = parseAddress(address);
    if (!parsed) return null;
    return this.pinger.pingOne(`${parsed.host}:${parsed.port}`, parsed.host, queryPort);
  }

  prioritizePings(addresses: string[]): void {
    this.pinger.prioritize(addresses);
  }

  async refreshServer(address: string, queryPort: number): Promise<Result<BrowseServer>> {
    const parsed = parseAddress(address);
    if (!parsed) return { ok: false, error: 'Invalid server address.' };
    const query = await queryDayZServer(parsed.host, parsed.port, { queryPort, timeoutMs: 3000 }).catch(() => null);
    const key = `${parsed.host}:${parsed.port}`;
    if (!query) return { ok: false, error: 'The server did not answer.' };

    const k = parseServerKeywords(query.info.keywords);
    // Mod list withheld: keep what the list knew instead of turning the row into "vanilla".
    const previous = this.lastBrowse?.servers.find((s) => s.address === key);
    const modIds = query.rulesError ? (previous?.modIds ?? null) : (query.dayz?.mods.map((m) => m.workshopId) ?? []);
    const installed = new Set(this.scan().mods.map((m) => m.workshopId));
    const server: BrowseServer = {
      address: key,
      host: parsed.host,
      port: parsed.port,
      queryPort: query.queryPort,
      name: query.info.name,
      map: query.info.map,
      players: query.info.players,
      maxPlayers: query.info.maxPlayers,
      queue: k.queue,
      perspective: k.perspective,
      gameTime: k.gameTime,
      version: query.info.version,
      modded: k.modded || (modIds?.length ?? 0) > 0,
      modCount: modIds ? modIds.length : null,
      missingMods: modIds ? modIds.filter((id) => !installed.has(id)).length : null,
      missingBytes: modIds ? missingBytes(modIds, installed, this.lastBrowse?.modSizes ?? {}) : null,
      modIds,
      passwordProtected: query.info.passwordProtected,
    };
    if (this.lastBrowse) {
      this.lastBrowse = { ...this.lastBrowse, servers: this.lastBrowse.servers.map((s) => (s.address === key ? server : s)) };
    }
    return { ok: true, value: server };
  }

  getEnvironment(): EnvironmentStatus {
    const s = this.settings.get();
    const steamFound = !!s.steamPath && isSteamDir(s.steamPath);
    const dayzFound = !!s.dayzPath && existsSync(s.dayzPath);
    return {
      steamPath: s.steamPath,
      dayzPath: s.dayzPath,
      steamFound,
      dayzFound,
      steamApiReady: this.workshop.init(),
      localBuild: steamFound ? (getLocalDayZBuild(s.steamPath)?.buildId ?? null) : null,
      appVersion: app.getVersion(),
    };
  }

  getSettings(): Settings {
    return this.settings.get();
  }

  updateSettings(patch: SettingsPatch): Settings {
    this.scanCache = null;
    return this.settings.update(patch);
  }

  detectPaths(): Settings {
    const current = this.settings.get();
    const steamPath = current.steamPath && isSteamDir(current.steamPath) ? current.steamPath : findSteamPath();
    const dayzPath = current.dayzPath && existsSync(current.dayzPath) ? current.dayzPath : findDayZPath(steamPath);
    this.scanCache = null;
    return this.settings.update({ steamPath, dayzPath });
  }

  async pickFolder(title: string): Promise<string | null> {
    const win = this.getWindow();
    const options = { title, properties: ['openDirectory' as const] };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  }

  private libraries(): string[] {
    return libraryPaths(this.settings.get().steamPath);
  }

  /**
   * Installed mods. Reading every mod folder blocks the main process, so a scan is reused:
   * without `force` for up to a minute, and with `force` as long as Steam's workshop files
   * show no change (two stat calls per library instead of a full rescan).
   */
  private scan(force = false): InstalledModScan {
    const steamPath = this.settings.get().steamPath;
    const cache = this.scanCache;
    const age = cache ? Date.now() - cache.at : Infinity;
    if (cache && cache.steamPath === steamPath && !force && age < SCAN_TTL_MS) return cache.scan;
    const libraries = this.libraries();
    const fingerprint = installedModsFingerprint(libraries);
    if (cache && cache.steamPath === steamPath && cache.fingerprint === fingerprint && age < SCAN_MAX_AGE_MS) return cache.scan;
    const scan = scanInstalledMods(libraries);
    this.scanCache = { at: Date.now(), steamPath, fingerprint, scan };
    return scan;
  }

  async queryServer(address: string, queryPort?: number): Promise<Result<ServerDetails>> {
    const parsed = parseAddress(address);
    if (!parsed) return { ok: false, error: 'Enter a server address like 1.2.3.4:2302.' };
    const started = Date.now();
    try {
      // UDP gets dropped now and then (busy routers, rate limits) – one slower retry before giving up.
      const result = await queryDayZServer(parsed.host, parsed.port, { queryPort, timeoutMs: 3000 }).catch(() =>
        queryDayZServer(parsed.host, parsed.port, { queryPort, timeoutMs: 6000 }),
      );
      // The full query takes several round trips, so its duration is not the ping. The list's own
      // measurement (A2S round trip, ICMP where it answers) is used instead, and stored for the list too.
      const elapsedMs = Date.now() - started;
      const ping = this.pinger.pingOne(`${parsed.host}:${parsed.port}`, parsed.host, result.queryPort).catch(() => null);
      const scan = this.scan(true);
      const serverMods = result.dayz?.mods ?? [];
      const match = matchRequiredMods(serverMods.map((m) => m.workshopId), scan);
      const installedIds = new Set(match.installed.map((m) => m.workshopId));
      const installedMods = scan.mods.filter((m) => installedIds.has(m.workshopId));
      const [report, details, measured] = await Promise.all([
        this.updates.check(installedMods),
        fetchPublishedFileDetails(match.missing, { logger: this.logger }),
        ping,
      ]);
      const pingMs = measured ?? elapsedMs;
      const outdated = new Set(report.outdated);
      const k = parseServerKeywords(result.info.keywords);
      const dayzPath = this.settings.get().dayzPath;
      const clientVersion = dayzPath ? readDayZVersion(dayzPath) : null;
      this.mods.rememberServerMods(parsed.host, parsed.port, result.info.name, serverMods.map((m) => m.workshopId));
      return {
        ok: true,
        value: {
          host: parsed.host,
          port: parsed.port,
          queryPort: result.queryPort,
          name: result.info.name,
          map: result.info.map,
          players: result.info.players,
          maxPlayers: result.info.maxPlayers,
          queue: k.queue,
          version: result.info.version,
          clientVersion,
          versionMismatch: isVersionMismatch(result.info.version, clientVersion),
          passwordProtected: result.info.passwordProtected,
          battlEye: k.battlEye,
          perspective: k.perspective,
          gameTime: k.gameTime,
          pingMs,
          discord: this.lastBrowse?.servers.find((s) => s.address === `${parsed.host}:${parsed.port}`)?.discord ?? null,
          modListIncomplete: result.dayz?.truncated ?? false,
          modListUnavailable: result.rulesError !== null,
          mods: serverMods.map((m) => ({
            workshopId: m.workshopId,
            name: m.name,
            status: !installedIds.has(m.workshopId) ? 'missing' : outdated.has(m.workshopId) ? 'outdated' : 'installed',
            size: details.details.get(m.workshopId)?.fileSize ?? scan.mods.find((x) => x.workshopId === m.workshopId)?.size ?? null,
          })),
        },
      };
    } catch (err) {
      this.logger.warn('[Query]', address, (err as Error).message);
      return { ok: false, error: 'The server did not answer. It may be offline, or its query port is blocked.' };
    }
  }

  async queryServers(servers: SavedServer[]): Promise<ServerSummary[]> {
    return mapLimit(servers, 16, async (s): Promise<ServerSummary> => {
      const started = Date.now();
      try {
        const info = s.queryPort
          ? await queryInfo(s.host, s.queryPort, { timeoutMs: 2500 })
          : (await queryDayZServer(s.host, s.port, { timeoutMs: 2500 })).info;
        return { host: s.host, port: s.port, online: true, name: info.name, map: info.map, players: info.players, maxPlayers: info.maxPlayers, pingMs: Date.now() - started };
      } catch {
        return { host: s.host, port: s.port, online: false };
      }
    });
  }

  async listInstalledMods(): Promise<InstalledModsReport> {
    const scan = this.scan(true);
    const report = await this.updates.check(scan.mods);
    const outdated = new Set(report.outdated);
    const unknown = new Set(report.unknown);
    const mods = scan.mods
      .map((m) => ({
        workshopId: m.workshopId,
        name: m.name,
        size: m.size,
        timeUpdated: m.timeUpdated,
        status: outdated.has(m.workshopId) ? ('outdated' as const) : unknown.has(m.workshopId) ? ('unknown' as const) : ('up-to-date' as const),
      }))
      .sort((a, b) => (a.name ?? a.workshopId).localeCompare(b.name ?? b.workshopId));
    return { mods, totalSize: mods.reduce((sum, m) => sum + m.size, 0), updateCheckFailed: report.apiError };
  }

  /** Mods a join needs: they jump the download queue. */
  async downloadMods(ids: string[]): Promise<Result<{ viaSteamApp: boolean }>> {
    return this.mods.download(ids, true);
  }

  getDownloadProgress(ids: string[]): DownloadProgress[] {
    return this.mods.progress(ids.filter(isWorkshopId));
  }

  getDownloadEstimate(): DownloadEstimate {
    return this.mods.estimate();
  }

  async getGameStatus(): Promise<GameStatus> {
    const running = await isDayZRunning();
    const starting = !running && (this.launching || Date.now() - this.launchStartedAt < LAUNCH_GRACE_MS);
    return { running, starting };
  }

  async joinServer(req: JoinRequest): Promise<Result<{ launchedMods: number }>> {
    const s = this.settings.get();
    if (!s.dayzPath) return { ok: false, error: 'DayZ folder is not set. Open the settings and select it.' };
    // A second DayZ start while the first one is still loading crashes with 0xc000009a.
    // The flag is set before any await so two quick clicks cannot both get through.
    if (this.launching) return { ok: false, error: 'DayZ is already starting. Give it a moment.' };
    this.launching = true;
    try {
      if (await isDayZRunning()) return { ok: false, error: 'DayZ is already running. Close it first to join another server.' };
      if (Date.now() - this.launchStartedAt < LAUNCH_GRACE_MS) return { ok: false, error: 'DayZ is already starting. Give it a moment.' };
      return await this.launch(req, s, s.dayzPath);
    } finally {
      this.launching = false;
    }
  }

  private async launch(req: JoinRequest, s: Settings, dayzDir: string): Promise<Result<{ launchedMods: number }>> {
    const result = await launchDayZ(
      {
        dayzDir,
        libraries: this.libraries(),
        host: req.host,
        port: req.port,
        modIds: req.modIds,
        password: req.password,
        profileName: s.profileName || undefined,
        extraArgs: s.extraArgs,
        windowed: s.windowed,
        emptyWorld: s.emptyWorld,
      },
      { logger: this.logger },
    );
    if (!result.ok) return { ok: false, error: result.error };
    this.launchStartedAt = Date.now();
    this.setPlaying(true);
    this.settings.rememberJoin({ host: req.host, port: req.port, queryPort: req.queryPort, name: req.name });
    this.mods.recordJoin(req.host, req.port, req.name ?? null, result.launchedMods);
    return { ok: true, value: { launchedMods: result.launchedMods.length } };
  }

  toggleFavorite(server: SavedServer): Settings {
    return this.settings.toggleFavorite(server);
  }

  async openDiscordInvite(code: string): Promise<void> {
    if (!/^[A-Za-z0-9-]{2,32}$/.test(code)) return;
    await shell.openExternal(`https://discord.gg/${code}`);
  }

  /** Mod images are a Tauri-only feature (Electron is being replaced): none here. */
  async getModPreviews(_ids: string[]): Promise<Record<string, string>> {
    return {};
  }

  async openWorkshopPage(id: string): Promise<void> {
    if (isWorkshopId(id)) await shell.openExternal(`https://steamcommunity.com/sharedfiles/filedetails/?id=${id}`);
  }

  // --- DayZ mod manager (logic lives in mod-manager.ts) ---

  getModOverview(): Promise<ModOverview> {
    return this.mods.overview();
  }

  getDownloadQueue(): DownloadQueueView {
    return this.mods.view();
  }

  controlDownloads(action: DownloadQueueAction, workshopId?: string): DownloadQueueView {
    return this.mods.control(action, workshopId);
  }

  queueModDownloads(ids: string[]): Promise<Result<{ viaSteamApp: boolean }>> {
    return this.mods.download(ids, false);
  }

  unsubscribeMods(ids: string[]): Promise<Result<{ unsubscribed: number }>> {
    return this.mods.unsubscribe(ids);
  }

  checkMods(ids: string[]): ModCheckResult[] {
    return this.mods.check(ids);
  }

  openModFolder(id: string): Promise<void> {
    return this.mods.openFolder(id);
  }

  // --- profiles, local servers, setup help (logic lives in play-setup.ts) ---

  listProfiles(): ProfilesView {
    return this.setup.listProfiles();
  }

  cloneProfile(sourceName: string, newName: string): Result<ProfilesView> {
    return this.setup.cloneProfile(sourceName, newName);
  }

  async openLogFolder(): Promise<void> {
    await shell.openPath(app.getPath('logs'));
  }

  openProfilesFolder(): Promise<void> {
    return this.setup.openProfilesFolder();
  }

  discoverLocalServers(includeLan: boolean): Promise<LocalServer[]> {
    return this.setup.discoverLocalServers(includeLan);
  }

  getSetupStatus(): Promise<SetupStatus> {
    return this.setup.setupStatus();
  }

  async closeDayZ(): Promise<Result<{ closed: boolean }>> {
    const result = await this.setup.closeDayZ();
    // The grace period after GameHub's own start no longer applies once DayZ is gone.
    if (result.ok) this.launchStartedAt = 0;
    return result;
  }

  cancelDownloads(ids: string[]): DownloadQueueView {
    return this.mods.cancel(ids);
  }

  setServerNote(address: string, text: string): Settings {
    const parsed = parseAddress(address);
    if (!parsed) return this.settings.get();
    return this.settings.setNote(`${parsed.host}:${parsed.port}`, text);
  }

  removeRecent(address: string): Settings {
    const parsed = parseAddress(address);
    if (!parsed) return this.settings.get();
    return this.settings.removeRecent(`${parsed.host}:${parsed.port}`);
  }
}
