import type { ArkServerInfo, GameId, GameMeta, PzServerInfo, RustMapPreview, RustServerInfo, ScumServerInfo, SevenDaysServerInfo } from '@gamehub/games';

export type { GameId, GameMeta } from '@gamehub/games';

/** A 7 Days to Die server's settings with what only the live A2S rules tell. */
/** Project Zomboid details: the list's flags plus what only the live A2S rules carry. */
export interface PzDetails extends PzServerInfo {
  description?: string;
  /** The mods' own names (not Workshop ids). */
  mods?: string[];
}

export interface SevenDaysDetails extends SevenDaysServerInfo {
  language?: string;
  /** The region the server names itself ("Europe", "NorthAmericaEast" …). */
  serverRegion?: string;
  description?: string;
  website?: string;
  /** Players need mods on their own PC. */
  requiresMod?: boolean;
  crossplay?: boolean;
  /** 0 nothing, 1 everything, 2 toolbelt, 3 backpack, 4 delete all. */
  dropOnDeath?: number;
  /** The game's own version text ("V.3.50.16"). */
  serverVersion?: string;
}

/**
 * Contract between the interface and the Rust backend. src/bridge.ts provides exactly these
 * methods as `window.gamehub`; each calls a Tauri command in src-tauri/src/lib.rs, which
 * checks its arguments.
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
  /** Start DayZ in a window (`-window`). */
  windowed: boolean;
  /** Skip the map behind the main menu (`-world=empty`) for a faster start. */
  emptyWorld: boolean;
  favorites: SavedServer[];
  recent: SavedServer[];
  /** Rust's favourites and played servers, kept apart from DayZ's. */
  rustFavorites: SavedServer[];
  rustRecent: SavedServer[];
  /** 7 Days to Die's favourites and played servers. */
  sevenDaysFavorites: SavedServer[];
  sevenDaysRecent: SavedServer[];
  /** SCUM's favourites and played servers. */
  scumFavorites: SavedServer[];
  scumRecent: SavedServer[];
  /** Project Zomboid's favourites and played servers. */
  pzFavorites: SavedServer[];
  pzRecent: SavedServer[];
  /** ARK: Survival Ascended's favourites and played servers. */
  asaFavorites: SavedServer[];
  asaRecent: SavedServer[];
  /** Personal notes per server, keyed by `host:port`. */
  notes: Record<string, string>;
  /** Show which Steam friends play DayZ and where (read from Steam on this PC). Off until turned on. */
  showFriends: boolean;
  /** Hides server names, addresses, notes and friends' names (lib/streamer-mode.ts), and the server in the Discord status. */
  streamerMode: boolean;
  /** Discord status while DayZ runs. Off until turned on. */
  discordStatus: boolean;
  /** The Discord status names the server and has a "Join server" button. */
  discordShowServer: boolean;
  /** Extra launch parameters for Rust, 7 Days to Die, SCUM, Project Zomboid and ARK, added to the Steam start (GameHub's connect part always wins). */
  rustExtraArgs: string;
  sevenDaysExtraArgs: string;
  scumExtraArgs: string;
  pzExtraArgs: string;
  asaExtraArgs: string;
  /** A Windows notice when a Rust favourite has wiped (while GameHub runs). On by default. */
  rustWipeAlerts: boolean;
}

export type SettingsPatch = Partial<
  Pick<Settings, 'steamPath' | 'dayzPath' | 'profileName' | 'extraArgs' | 'windowed' | 'emptyWorld' | 'showFriends' | 'streamerMode' | 'discordStatus' | 'discordShowServer' | 'rustExtraArgs' | 'sevenDaysExtraArgs' | 'scumExtraArgs' | 'pzExtraArgs' | 'asaExtraArgs' | 'rustWipeAlerts'>
>;

/** A Steam friend playing DayZ right now. */
export interface FriendInGame {
  name: string;
  /** `host:gamePort` of their server, when Steam knows it. */
  server: string | null;
}

/** A world 7 Days to Die downloaded from a server (SavesLocal\<id>). */
export interface SevenDaysWorld {
  id: string;
  /** `ip:port` of the server(s) it came from. */
  servers: string[];
  worldName: string | null;
  gameName: string | null;
  gameVersion: string | null;
  size: number;
  /** Last play or download, ms since 1970. */
  lastUsed: number | null;
  /** The download finished. */
  complete: boolean;
}

export interface SevenDaysWorlds {
  gameRunning: boolean;
  folder: string | null;
  worlds: SevenDaysWorld[];
}

export interface FriendsView {
  /** The player turned friends on (Settings). */
  enabled: boolean;
  /** Steam runs, so the friends list could be read. */
  steamReady: boolean;
  playing: FriendInGame[];
}

export interface EnvironmentStatus {
  steamPath: string | null;
  dayzPath: string | null;
  steamFound: boolean;
  dayzFound: boolean;
  /** Steam client is running and the Workshop API is usable. */
  steamApiReady: boolean;
  localBuild: string | null;
  appVersion: string;
  /** This build can set a Discord status (it has a Discord application id). */
  discordAvailable: boolean;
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
  /** The server answered but did not send its mod list at all: mods unknown, not "vanilla". */
  modListUnavailable?: boolean;
  pingMs: number;
  /** DayZ version of the installed game (`1.30.164423`), when it could be read. */
  clientVersion?: string | null;
  /** The server runs another DayZ build than the installed game: DayZ will likely refuse the join. */
  versionMismatch?: boolean;
  /** Rust servers only. */
  rust?: RustServerInfo;
  /** 7 Days to Die servers only: settings, plus texts from the live query. */
  sevenDays?: SevenDaysDetails | null;
  /** SCUM servers only: play style, official, password, in-game time (from the list). */
  scum?: ScumServerInfo | null;
  /** Project Zomboid servers only: flags, plus description and mod names from the live query. */
  pz?: PzDetails | null;
  /** ARK: Survival Ascended servers only: PvE, official, platforms, mods, day (from the list). */
  ark?: ArkServerInfo | null;
  /** The server's Discord (from the server list), when known. */
  discord?: ServerDiscord | null;
  /** Why this may be a fake server (bots, copied name, test server); empty when nothing stands out. */
  suspect?: string[];
  /** Paid DLCs the server needs. */
  dlcs?: DlcNeed[];
  /** Mods the server runs in an older version than the Workshop's (from LauncherDB): joining may fail. */
  serverOutdatedMods?: string[];
  /** Shown from the server list and local caches while the live query is still running. */
  preview?: boolean;
}

/** A paid DayZ DLC a server needs. */
export interface DlcNeed {
  id: 'frostline' | 'badlands';
  name: string;
  steamAppId: number;
  /** Null while Steam is not running: GameHub cannot tell. */
  owned: boolean | null;
}

/** A server's Discord: invite code (https://discord.gg/<code>) and the Discord server's name. */
export interface ServerDiscord {
  code: string;
  name: string | null;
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

/** Mod download speed, for time estimates before and during a download. */
export interface DownloadEstimate {
  /** Expected speed in bytes per second (earlier downloads, else a quick speed test); null when unknown. */
  averageBytesPerSecond: number | null;
  /** 'downloads': measured on real Steam downloads; 'speedtest': only the quick line test so far. */
  source: 'downloads' | 'speedtest' | null;
  /** Combined speed of the downloads running right now (0 when none). */
  liveBytesPerSecond: number;
}

export interface JoinRequest {
  host: string;
  port: number;
  queryPort?: number;
  name?: string;
  modIds: string[];
  password?: string;
}

/** The server's state right before a join (see `checkJoin`). */
export interface JoinCheck {
  /** False: the server did not answer in time, the join goes ahead with what the details showed. */
  answered: boolean;
  /** Its mod list right now, in load order; null when it did not send one. */
  modIds: string[] | null;
  /** The mods differ from the ones the details showed. */
  changed: boolean;
  /** Mods of the live list that are not installed. */
  missing: string[];
  passwordProtected: boolean | null;
}

/** Where a server stands, from its IP address (server list service; same list as SERVER_REGIONS in dayz-core). */
export type ServerRegion = 'eu' | 'us-east' | 'us-west' | 'ru' | 'asia' | 'oce' | 'sa' | 'af';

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
  /** Download size of the missing mods in bytes; null when a size or the mod list is unknown. */
  missingBytes?: number | null;
  /** The server's Discord, when the server list found and confirmed one. */
  discord?: ServerDiscord | null;
  /** Workshop ids in load order; null when the mod list is not known yet. */
  modIds: string[] | null;
  /** Join needs a password; null when not known yet. */
  passwordProtected: boolean | null;
  /** Rust servers: wipe, team limit, gather rate, modes and region from the Steam tags. */
  rust?: RustServerInfo;
  /** 7 Days to Die servers: day, PvE/PvP, XP, loot … from the Steam list; null when unreadable. */
  sevenDays?: SevenDaysServerInfo | null;
  /** SCUM servers: play style, official, password, in-game time; null when the list has none. */
  scum?: ScumServerInfo | null;
  /** Project Zomboid servers: PvP, mods, whitelist, password; null when the list has none. */
  pz?: PzServerInfo | null;
  /** ARK: Survival Ascended servers: PvE, official, platforms, mods, day; null when the list has none. */
  ark?: ArkServerInfo | null;
  /** Why this may be a fake server; empty when nothing stands out. */
  suspect?: string[];
  /** Where the server stands; null when the server list does not know (older service, no IP data). */
  region?: ServerRegion | null;
  /** Country the server stands in (ISO code, by IP address); only Rust lists from LauncherDB so far. */
  country?: string;
  /** LauncherDB's number for the server (unique within a game); absent when the list came from elsewhere. */
  listId?: number;
  /** Minutes between two restarts, as LauncherDB worked it out; absent when unknown. */
  restartEveryMin?: number;
  /** The next restart (Unix ms) as of when the list was made (lib/restart.ts counts on); absent when unknown. */
  nextRestartAt?: number;
  /** Paid DLCs the server needs (`frostline`, `badlands`). */
  dlcs?: string[];
  /** Mods this server runs in an older version than the Workshop's (LauncherDB only). */
  modsOutdated?: string[];
}

/** Player counts of a server over time (LauncherDB), oldest first. */
export interface PlayerHistory {
  /** Every check (every 30 minutes to 2 hours) of the last 7 days. */
  points: PlayerHistoryPoint[];
  /** One row per day (UTC), as far back as LauncherDB has been watching. */
  daily: PlayerHistoryDay[];
  peak24h: number | null;
}

export interface PlayerHistoryPoint {
  /** Unix ms. */
  t: number;
  players: number;
  maxPlayers: number;
  /** False: the server did not answer this check; `players` says nothing then. */
  online: boolean;
}

export interface PlayerHistoryDay {
  /** `2026-12-17` */
  date: string;
  avg: number;
  peak: number;
}

/** Mod lists this PC read itself (details, background reads), as updated list rows. */
export interface ModListUpdates {
  version: number;
  servers: BrowseServer[];
  modNames: Record<string, string>;
  prefetch: { running: boolean; done: number; total: number };
}

export interface BrowseList {
  generatedAt: number;
  servers: BrowseServer[];
  /** Workshop id → mod name for the mods in `servers`. */
  modNames: Record<string, string>;
  /** Workshop id → download size in bytes, where the server list knows it. */
  modSizes?: Record<string, number>;
  /** Who sent the list: LauncherDB (`gamehubdb`) or, when it does not answer, the GameHub service. */
  source?: ListSource;
}

export type ListSource = 'gamehubdb' | 'gamehub';

export interface GameStatus {
  running: boolean;
  starting: boolean;
  /** The game's own window is open (its loading screen or menu), not only its process. */
  window: boolean;
}

/** Progress of the background ping sweep, without the values (cheap to poll). */
export interface PingStatus {
  running: boolean;
  measured: number;
  total: number;
}

export interface PingSnapshot extends PingStatus {
  /**
   * Game address → round trip in ms; null = no answer. Missing = not measured yet.
   * With `since`, only the values that changed after that version.
   */
  pings: Record<string, number | null>;
  /** Pass as `since` next time to receive only newer values. */
  version: number;
  /** True when `pings` holds every value, false when it only holds changes. */
  full: boolean;
}

export interface GameHubApi {
  /** Games this build supports, in display order. */
  listGames(): Promise<GameMeta[]>;
  /** Games Steam has installed on this PC; empty when Steam was not found (then nothing is known). */
  installedGames(): Promise<GameId[]>;
  /** Players online right now per game id (LauncherDB stats, top bar); empty when unknown or while a game runs. */
  getPlayersOnline(): Promise<Partial<Record<GameId, number>>>;
  listServers(game?: GameId): Promise<Result<BrowseList>>;
  /** Starts measuring ping to every server of the last loaded list (no-op while running or fresh). */
  /** Measures the pings of the last list of that game (DayZ when none is given). */
  startPingSweep(game?: GameId): Promise<void>;
  /** Ping values; with `since` (a previous `version`) only the ones that changed since then. */
  getPings(since?: number): Promise<PingSnapshot>;
  /** Rows whose mod list this PC read after `since` (a version from the last call, 0 at first). */
  getModListUpdates(since: number): Promise<ModListUpdates>;
  /** Sweep progress only, for the sidebar. */
  getPingStatus(): Promise<PingStatus>;
  /** Re-queries one server (players, mods, ping) and updates the cached list. */
  refreshServer(address: string, queryPort: number, game?: GameId): Promise<Result<BrowseServer>>;
  /** Fast single ping (ICMP where answered, else A2S); also stored for the list. */
  pingServer(address: string, queryPort: number): Promise<number | null>;
  /** Addresses visible in the list right now; the background sweep measures them next. */
  prioritizePings(addresses: string[]): Promise<void>;
  /** Measures these servers of a game right away, beside any running sweep (after a game switch). */
  pingVisible(game: GameId, addresses: string[]): Promise<void>;
  getEnvironment(): Promise<EnvironmentStatus>;
  getSettings(): Promise<Settings>;
  updateSettings(patch: SettingsPatch): Promise<Settings>;
  detectPaths(): Promise<Settings>;
  pickFolder(title: string): Promise<string | null>;
  queryServer(address: string, queryPort?: number, game?: GameId): Promise<Result<ServerDetails>>;
  queryServers(servers: SavedServer[]): Promise<ServerSummary[]>;
  /** Details of a listed server at once, from the server list and local caches (no network); null when not listed. */
  previewServer(address: string): Promise<ServerDetails | null>;
  listInstalledMods(): Promise<InstalledModsReport>;
  downloadMods(workshopIds: string[]): Promise<Result<{ viaSteamApp: boolean }>>;
  getDownloadProgress(workshopIds: string[]): Promise<DownloadProgress[]>;
  getDownloadEstimate(): Promise<DownloadEstimate>;
  joinServer(request: JoinRequest, game?: GameId): Promise<Result<{ launchedMods: number }>>;
  /** Asks the server once more right before a join: mods or password may have changed since the details opened. */
  checkJoin(host: string, port: number, queryPort: number, modIds: string[]): Promise<JoinCheck>;
  /** Worlds 7 Days to Die downloaded from servers (kept in its SavesLocal folder). */
  listSevenDaysWorlds(): Promise<SevenDaysWorlds>;
  /** Deletes downloaded 7 Days to Die worlds (only while the game is closed); bytes freed. */
  deleteSevenDaysWorlds(ids: string[]): Promise<Result<number>>;
  /** Steam friends playing `game` (DayZ when left out), once the player turned friends on. Read locally from Steam. */
  getFriends(game?: GameId): Promise<FriendsView>;
  /** Server a `gamehub://connect/…` link asked to open (and its game), once; null when there is none. */
  takeOpenRequest(): Promise<{ game: GameId; address: string; join: boolean } | null>;
  /** Web link to a server of `game` (DayZ when left out) that shows as a card in Discord; null for an address that cannot be shared. */
  shareLink(address: string, game?: GameId): Promise<string | null>;
  /** Mods of the last game that looked damaged when DayZ closed, once; empty when all were fine. */
  takeDamagedMods(): Promise<DamagedMod[]>;
  /** The player's Steam name (offered as the in-game name); null while Steam is not running. */
  getSteamName(): Promise<string | null>;
  /** Notes of the update GameHub just installed, once ("What's new"); null otherwise. */
  takeWhatsNew(): Promise<WhatsNew | null>;
  /** Whether the game (DayZ when left out) is running and shows its window; for DayZ also whether GameHub started it within the last few minutes. */
  getGameStatus(game?: GameId): Promise<GameStatus>;
  /** Brings the game's window to the front, unless the player is in another program. */
  focusGame(game: GameId): Promise<void>;
  toggleFavorite(server: SavedServer, game?: GameId): Promise<Settings>;
  openWorkshopPage(workshopId: string): Promise<void>;
  /** Small Workshop preview images of these mods (id → URL); mods without one are left out. */
  getModPreviews(workshopIds: string[]): Promise<Record<string, string>>;
  /** Opens a server's Discord invite (https://discord.gg/<code>) in the browser or Discord app. */
  openDiscordInvite(code: string): Promise<void>;
  /** A Windows notice (wipe alerts), worded by the interface. */
  showNotification(title: string, body: string, join?: { game: GameId; address: string }): Promise<void>;
  /** Opens the Steam store page of a DayZ DLC (`frostline`, `badlands`). */
  openDlcStorePage(dlc: string): Promise<void>;
  /** Opens the website of the IP data behind server regions (IPinfo for LauncherDB lists, else DB-IP). */
  openIpDataCredit(source: ListSource): Promise<void>;
  /** Player counts of a listed server over time; `id` is its `listId`. Null when there are none for it. */
  getPlayerHistory(game: GameId, id: number): Promise<Result<PlayerHistory | null>>;
  /** Picture of a procedural Rust map (size + seed) from RustMaps.com; null when the service is not reached. */
  getRustMap(size: number, seed: number): Promise<RustMapPreview | null>;
  /** Opens a map's page on RustMaps.com in the browser. */
  openRustMap(url: string): Promise<void>;
  /** Opens a link from a server's description, or its website, in the browser (web pages only). */
  openServerLink(url: string): Promise<void>;
  // --- DayZ mod manager ---
  /** Every installed or subscribed mod with update, download and usage state. */
  getModOverview(): Promise<ModOverview>;
  getDownloadQueue(): Promise<DownloadQueueView>;
  controlDownloads(action: DownloadQueueAction, workshopId?: string): Promise<DownloadQueueView>;
  /** Adds mods to the end of the download queue (updates, missing subscriptions, repairs). */
  queueModDownloads(workshopIds: string[]): Promise<Result<{ viaSteamApp: boolean }>>;
  /** Unsubscribes in Steam; Steam deletes the files once GameHub closes. */
  unsubscribeMods(workshopIds: string[]): Promise<Result<{ unsubscribed: number }>>;
  /** Quick file check of installed mods (addons folder, non-empty .pbo files). */
  checkMods(workshopIds: string[]): Promise<ModCheckResult[]>;
  openModFolder(workshopId: string): Promise<void>;
  // --- DayZ profiles, Direct Connect discovery, setup help ---
  listProfiles(): Promise<ProfilesView>;
  /** Copies a profile (keybinds, presets, options) under a new name. */
  cloneProfile(sourceName: string, newName: string): Promise<Result<ProfilesView>>;
  openProfilesFolder(): Promise<void>;
  /** Opens Steam's download settings, where the player can limit the speed (for everything Steam loads). */
  openSteamDownloadSettings(): Promise<void>;
  /** Opens the folder with GameHub's own log files (for bug reports). */
  openLogFolder(): Promise<void>;
  /** Opens the folder where 7 Days to Die keeps worlds downloaded from servers. */
  openSevenDaysWorldsFolder(): Promise<void>;
  /** DayZ servers on this PC, plus the home network when `includeLan` is true. */
  discoverLocalServers(includeLan: boolean): Promise<LocalServer[]>;
  /** What keeps Steam or DayZ from working, with fixes and a copyable report. */
  getSetupStatus(): Promise<SetupStatus>;
  /** Ends a running DayZ client (for "close DayZ and join"). */
  closeDayZ(): Promise<Result<{ closed: boolean }>>;
  /** Cancel on the launch screen: ends the game GameHub is starting. */
  cancelGameStart(game: GameId): Promise<Result<{ closed: boolean }>>;
  /** Drops waiting downloads and skips running ones (cancelling a join's downloads). */
  cancelDownloads(workshopIds: string[]): Promise<DownloadQueueView>;
  /** Of these mods, the ones GameHub subscribed itself (not the player's earlier ones): what undoing a cancelled join removes. */
  getNewSubscriptions(workshopIds: string[]): Promise<string[]>;
  /** A server's downloads ended: GameHub keeps which of these mods it subscribed for that server. */
  rememberServerDownloads(address: string, workshopIds: string[]): Promise<void>;
  /** Mods GameHub downloaded for this server that no joined or favourite server needs ("Remove this server's mods"). */
  getServerOnlyMods(address: string): Promise<string[]>;
  /** Servers that have such mods. */
  getServersWithOnlyMods(): Promise<string[]>;
  // --- Browse extras ---
  /** Saves (or with empty text removes) the personal note for a server. */
  setServerNote(address: string, text: string): Promise<Settings>;
  /** Drops a server from "Recently played" ("host:port"). */
  removeRecent(address: string, game?: GameId): Promise<Settings>;
  // --- App updates ---
  getUpdateStatus(): Promise<UpdateStatus>;
  /** Checks the update server now. */
  checkForUpdates(): Promise<UpdateStatus>;
  /** Closes GameHub and installs a downloaded update; false when none is ready. */
  installUpdate(): Promise<boolean>;
  /** Version for Nexus Mods: opens GameHub's page there. */
  openNexusPage(): Promise<void>;
}

/**
 * GameHub's own updates. `downloading` covers "found a newer version"; it then downloads in
 * the background and becomes `ready`. A ready update installs on the next close at the latest.
 * `installing`: GameHub is about to close for the installer and starts again by itself.
 * The version for Nexus Mods never updates itself: it is `manual`, or `available` once it knows of a
 * newer version on its page there.
 */
export type UpdateState = 'manual' | 'available' | 'disabled' | 'idle' | 'checking' | 'up-to-date' | 'downloading' | 'ready' | 'installing' | 'error';

export interface UpdateStatus {
  state: UpdateState;
  currentVersion: string;
  /** The newer version, once one was found. */
  version: string | null;
  percent: number | null;
  /** Why updates are off (`disabled`) or what went wrong (`error`). */
  error: string | null;
  /** Unix ms of the last finished check. */
  checkedAt: number | null;
  /** Version for Nexus Mods: its page there, once this build knows it. */
  page: string | null;
}

/** Window event fired when a `gamehub://connect/…` link arrives while GameHub is already open. */
export const OPEN_REQUEST_EVENT = 'gamehub:open-request';
/** Window event fired when mods of the last game looked damaged after DayZ closed. */
export const DAMAGED_MODS_EVENT = 'gamehub:damaged-mods';
/** Window event: the update status changed (checking, downloading, ready…); read getUpdateStatus(). */
export const UPDATE_STATUS_EVENT = 'gamehub:update-status';
/** Window event (CustomEvent, detail: RustWiped[]): Rust favourites just wiped (wipe alerts). */
export const RUST_WIPED_EVENT = 'gamehub:rust-wiped';

/** A Rust favourite that just wiped. */
export interface RustWiped {
  address: string;
  name: string;
}

export const API_METHODS = [
  'listGames',
  'installedGames',
  'getPlayersOnline',
  'listServers',
  'startPingSweep',
  'getPings',
  'getModListUpdates',
  'getPingStatus',
  'refreshServer',
  'pingServer',
  'prioritizePings',
  'pingVisible',
  'getEnvironment',
  'getSettings',
  'updateSettings',
  'detectPaths',
  'pickFolder',
  'queryServer',
  'queryServers',
  'previewServer',
  'listInstalledMods',
  'downloadMods',
  'getDownloadProgress',
  'getDownloadEstimate',
  'joinServer',
  'checkJoin',
  'getGameStatus',
  'focusGame',
  'getFriends',
  'listSevenDaysWorlds',
  'deleteSevenDaysWorlds',
  'takeOpenRequest',
  'shareLink',
  'takeDamagedMods',
  'getSteamName',
  'takeWhatsNew',
  'toggleFavorite',
  'openWorkshopPage',
  'getModPreviews',
  'openDiscordInvite',
  'showNotification',
  'openDlcStorePage',
  'openIpDataCredit',
  'getPlayerHistory',
  'getRustMap',
  'openRustMap',
  'openServerLink',
  'getModOverview',
  'getDownloadQueue',
  'controlDownloads',
  'queueModDownloads',
  'unsubscribeMods',
  'checkMods',
  'openModFolder',
  'findDzsaImport',
  'runDzsaImport',
  'pickDzsaFolder',
  'listProfiles',
  'cloneProfile',
  'openProfilesFolder',
  'openSteamDownloadSettings',
  'openLogFolder',
  'openSevenDaysWorldsFolder',
  'discoverLocalServers',
  'getSetupStatus',
  'closeDayZ',
  'cancelGameStart',
  'cancelDownloads',
  'getNewSubscriptions',
  'rememberServerDownloads',
  'getServerOnlyMods',
  'getServersWithOnlyMods',
  'setServerNote',
  'removeRecent',
  'getUpdateStatus',
  'checkForUpdates',
  'installUpdate',
  'openNexusPage',
] as const satisfies ReadonlyArray<keyof GameHubApi>;

export type ApiMethod = (typeof API_METHODS)[number];

export const channel = (method: ApiMethod): string => `gamehub:${method}`;

// --- DayZ mod manager ---

export type DownloadQueueState = 'queued' | 'downloading' | 'done' | 'failed' | 'skipped';

export interface DownloadQueueItem {
  workshopId: string;
  name: string | null;
  /** `install` = new on this PC, `update` = files replaced. Null until it starts. */
  kind: 'install' | 'update' | null;
  /** Needed for a join; jumps the queue. */
  priority: boolean;
  state: DownloadQueueState;
  bytesDone: number;
  bytesTotal: number;
  /** Bytes per second. */
  speed: number;
  etaSeconds: number | null;
  addedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  message: string | null;
}

export interface DownloadQueueView {
  items: DownloadQueueItem[];
  active: number;
  queued: number;
  failed: number;
  bytesRemaining: number;
  speed: number;
  steamReady: boolean;
}

export const DOWNLOAD_QUEUE_ACTIONS = ['skip', 'remove', 'retry', 'retryFailed', 'prioritize', 'clearFinished', 'clearQueue'] as const;
export type DownloadQueueAction = (typeof DOWNLOAD_QUEUE_ACTIONS)[number];

export interface ModOverviewEntry {
  workshopId: string;
  name: string | null;
  /** Bytes on disk (Workshop size when not installed). */
  size: number;
  /** Workshop update time of the installed copy, unix seconds. */
  timeUpdated: number;
  /** Files are on disk. */
  installed: boolean;
  /** Subscribed in Steam; null when Steam is not available. */
  subscribed: boolean | null;
  update: 'up-to-date' | 'outdated' | 'unknown';
  download: DownloadQueueState | null;
  downloadMessage: string | null;
  /** Unix ms of the last join through GameHub that loaded this mod. */
  lastUsed: number | null;
  joins: number;
  /** Names of servers that need this mod (joined or opened in GameHub), most recently joined first (max 10). */
  usedOn: string[];
  /** Favourite servers whose last known mod list contains this mod. */
  requiredByFavorites: string[];
  /** Why the mod needs the player, or null. */
  attention: 'outdated' | 'missing' | 'failed' | null;
  /** Unsubscribed but still on disk: Steam removes it when GameHub closes. */
  removalPending: boolean;
  /** A map (terrain) mod, from its Workshop tags or a well-known map name. */
  isMap: boolean;
}

export interface ModOverview {
  mods: ModOverviewEntry[];
  totalSize: number;
  updateCheckFailed: boolean;
  steamReady: boolean;
  /** Unix ms since when GameHub records mod usage. */
  usageSince: number;
}

export interface WhatsNew {
  version: string;
  notes: string;
}

export interface DamagedMod {
  workshopId: string;
  name: string;
  problems: string[];
}

export interface ModCheckResult {
  workshopId: string;
  ok: boolean;
  problems: string[];
}

// ─── DZSA import ────────────────────────────────────────────────────────────

export interface DzsaImportPreview {
  /** A DZSA Launcher installation with settings was found. */
  found: boolean;
  /** Folder the data is read from, null when nothing was found. */
  dir: string | null;
  favourites: number;
  recent: number;
  /** Unix ms of a previous import, null if never imported. */
  importedAt: number | null;
}

export interface DzsaImportResult {
  /** New entries added (servers already in GameHub are not counted). */
  favourites: number;
  recent: number;
  /** Found and reachable, but already in GameHub (so nothing to add). */
  favouritesKnown: number;
  recentKnown: number;
  /** Servers that did not answer, so their game port is unknown. */
  skipped: number;
}

/** Outcome of choosing the DZSA data folder by hand. */
export type DzsaFolderPick =
  | { status: 'canceled' }
  /** The chosen folder holds no DZSA settings.json. */
  | { status: 'invalid'; dir: string }
  | { status: 'ok'; preview: DzsaImportPreview };

// Declaration merging keeps these additions at the end of the file.
export interface GameHubApi {
  /** Looks for a DZSA Launcher installation to import from. */
  findDzsaImport(): Promise<DzsaImportPreview>;
  /** Imports DZSA favourites and recently played servers. */
  runDzsaImport(): Promise<DzsaImportResult>;
  /** Lets the user choose DZSA's data folder when it is not found automatically. */
  pickDzsaFolder(): Promise<DzsaFolderPick>;
}

// --- DayZ profiles, Direct Connect discovery, setup help ---

export interface ProfileInfo {
  name: string;
  /** `main` = the Windows account's profile in Documents\DayZ. */
  location: 'main' | 'other';
  hasKeybinds: boolean;
  /** Unix ms of the newest profile file. */
  lastModified: number;
}

export interface ProfilesView {
  /** Folder DayZ keeps profiles in (Documents\DayZ). */
  profilesDir: string;
  profiles: ProfileInfo[];
}

export interface LocalServer {
  /** `host:gamePort`, the value Direct Connect and joins use. */
  address: string;
  host: string;
  port: number;
  queryPort: number;
  /** `pc` = runs on this computer, `lan` = another computer in the home network. */
  source: 'pc' | 'lan';
  name: string;
  map: string | null;
  players: number | null;
  maxPlayers: number | null;
  passwordProtected: boolean;
  version: string | null;
  /** False for a server process on this PC that does not answer queries (yet). */
  answering: boolean;
}

export interface SetupProblemView {
  code: string;
  severity: 'error' | 'warning';
  title: string;
  fix: string;
}

export interface SetupStatus {
  problems: SetupProblemView[];
  /** Plain text for a support chat; user name and home folder removed. */
  report: string;
}
