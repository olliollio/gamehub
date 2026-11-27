import type { GameId, GameMeta } from '@gamehub/games';

export type { GameId, GameMeta } from '@gamehub/games';

/**
 * Contract between the Electron main process and the renderer. The preload script
 * exposes exactly these methods as `window.gamehub`; every call goes through
 * `ipcRenderer.invoke('gamehub:<method>', ...args)` and is validated in main.
 */

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export interface SavedServer {
  host: string;
  port: number;
  queryPort?: number;
  name?: string;
  /** Unix ms of the last join from GameHub. */
  lastJoined?: number;
}

export interface Settings {
  steamPath: string | null;
  dayzPath: string | null;
  /** In-game character name passed as -name; empty = DayZ default. */
  profileName: string;
  /** Extra DayZ launch parameters, e.g. `-world=empty -cpuCount=4`. */
  extraArgs: string;
  favorites: SavedServer[];
  recent: SavedServer[];
}

export type SettingsPatch = Partial<Pick<Settings, 'steamPath' | 'dayzPath' | 'profileName' | 'extraArgs'>>;

export interface EnvironmentStatus {
  steamPath: string | null;
  dayzPath: string | null;
  steamFound: boolean;
  dayzFound: boolean;
  /** Steam client is running and the Workshop API is usable. */
  steamApiReady: boolean;
  localBuild: string | null;
  appVersion: string;
}

export type ModStatus = 'installed' | 'missing' | 'outdated' | 'downloading';

export interface ServerMod {
  workshopId: string;
  name: string;
  status: ModStatus;
  /** Size in bytes from the Workshop, when known. */
  size: number | null;
}

export interface ServerDetails {
  host: string;
  port: number;
  queryPort: number;
  name: string;
  map: string;
  players: number;
  maxPlayers: number;
  queue: number | null;
  version: string;
  passwordProtected: boolean;
  battlEye: boolean;
  perspective: '1PP' | '3PP' | null;
  /** In-game time `HH:MM`. */
  gameTime: string | null;
  mods: ServerMod[];
  /** The server did not publish its full mod list. */
  modListIncomplete: boolean;
  pingMs: number;
}

export interface ServerSummary {
  host: string;
  port: number;
  online: boolean;
  name?: string;
  map?: string;
  players?: number;
  maxPlayers?: number;
  pingMs?: number;
}

export interface InstalledModInfo {
  workshopId: string;
  name: string | null;
  size: number;
  timeUpdated: number;
  status: 'up-to-date' | 'outdated' | 'unknown';
}

export interface InstalledModsReport {
  mods: InstalledModInfo[];
  totalSize: number;
  updateCheckFailed: boolean;
}

export interface DownloadProgress {
  workshopId: string;
  state: 'queued' | 'downloading' | 'installed' | 'unknown';
  bytesDone: number;
  bytesTotal: number;
}

export interface JoinRequest {
  host: string;
  port: number;
  queryPort?: number;
  name?: string;
  modIds: string[];
  password?: string;
}

export interface BrowseServer {
  address: string;
  host: string;
  port: number;
  queryPort: number;
  name: string;
  map: string;
  players: number;
  maxPlayers: number;
  queue: number | null;
  perspective: '1PP' | '3PP' | null;
  gameTime: string | null;
  version: string;
  modded: boolean;
  /** Null when the mod list is not known yet. */
  modCount: number | null;
  /** Mods of this server that are not installed locally; null when unknown. */
  missingMods: number | null;
}

export interface BrowseList {
  generatedAt: number;
  servers: BrowseServer[];
}

export interface GameStatus {
  running: boolean;
  starting: boolean;
}

export interface PingSnapshot {
  /** Game address → round trip in ms; null = no answer. Missing = not measured yet. */
  pings: Record<string, number | null>;
  running: boolean;
  measured: number;
  total: number;
}

export interface GameHubApi {
  /** Games this build supports, in display order. */
  listGames(): Promise<GameMeta[]>;
  listServers(game?: GameId): Promise<Result<BrowseList>>;
  /** Starts measuring ping to every server of the last loaded list (no-op while running or fresh). */
  startPingSweep(): Promise<void>;
  getPings(): Promise<PingSnapshot>;
  /** Re-queries one server (players, mods, ping) and updates the cached list. */
  refreshServer(address: string, queryPort: number, game?: GameId): Promise<Result<BrowseServer>>;
  /** Fast single ping (ICMP where answered, else A2S); also stored for the list. */
  pingServer(address: string, queryPort: number): Promise<number | null>;
  /** Addresses visible in the list right now; the background sweep measures them next. */
  prioritizePings(addresses: string[]): Promise<void>;
  getEnvironment(): Promise<EnvironmentStatus>;
  getSettings(): Promise<Settings>;
  updateSettings(patch: SettingsPatch): Promise<Settings>;
  detectPaths(): Promise<Settings>;
  pickFolder(title: string): Promise<string | null>;
  queryServer(address: string, queryPort?: number, game?: GameId): Promise<Result<ServerDetails>>;
  queryServers(servers: SavedServer[]): Promise<ServerSummary[]>;
  listInstalledMods(): Promise<InstalledModsReport>;
  downloadMods(workshopIds: string[]): Promise<Result<{ viaSteamApp: boolean }>>;
  getDownloadProgress(workshopIds: string[]): Promise<DownloadProgress[]>;
  joinServer(request: JoinRequest, game?: GameId): Promise<Result<{ launchedMods: number }>>;
  /** Whether DayZ is running, and whether GameHub started it within the last few minutes. */
  getGameStatus(): Promise<GameStatus>;
  toggleFavorite(server: SavedServer): Promise<Settings>;
  openWorkshopPage(workshopId: string): Promise<void>;
}

export const API_METHODS = [
  'listGames',
  'listServers',
  'startPingSweep',
  'getPings',
  'refreshServer',
  'pingServer',
  'prioritizePings',
  'getEnvironment',
  'getSettings',
  'updateSettings',
  'detectPaths',
  'pickFolder',
  'queryServer',
  'queryServers',
  'listInstalledMods',
  'downloadMods',
  'getDownloadProgress',
  'joinServer',
  'getGameStatus',
  'toggleFavorite',
  'openWorkshopPage',
] as const satisfies ReadonlyArray<keyof GameHubApi>;

export type ApiMethod = (typeof API_METHODS)[number];

export const channel = (method: ApiMethod): string => `gamehub:${method}`;
