/**
 * `window.gamehub`: the interface the UI talks to (src/shared/ipc.ts), backed by Tauri.
 *
 * Every method calls a Rust command in src-tauri/src/lib.rs. Argument names are camelCase here
 * and snake_case in Rust; Tauri converts between them.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { DAMAGED_MODS_EVENT, OPEN_REQUEST_EVENT, RUST_WIPED_EVENT, UPDATE_STATUS_EVENT, type GameHubApi, type RustWiped } from './shared/ipc';

const api: GameHubApi = {
  listGames: () => invoke('list_games'),
  installedGames: () => invoke('installed_games'),
  getPlayersOnline: () => invoke('get_players_online'),
  listServers: (game) => invoke('list_servers', { game: game ?? 'dayz' }),
  startPingSweep: (game) => invoke('start_ping_sweep', { game: game ?? null }),
  getPings: (since) => invoke('get_pings', { since: since ?? null }),
  getModListUpdates: (since) => invoke('get_mod_list_updates', { since }),
  getPingStatus: () => invoke('get_ping_status'),
  pingServer: (address, queryPort) => invoke('ping_server', { address, queryPort }),
  prioritizePings: (addresses) => invoke('prioritize_pings', { addresses }),
  pingVisible: (game, addresses) => invoke('ping_visible', { game, addresses }),
  getEnvironment: () => invoke('get_environment'),
  getSettings: () => invoke('get_settings'),
  updateSettings: (patch) => invoke('update_settings', { patch }),
  detectPaths: () => invoke('detect_paths'),
  pickFolder: (title) => invoke('pick_folder', { title }),
  toggleFavorite: (server, game) => invoke('toggle_favorite', { server, game: game ?? null }),
  setServerNote: (address, text) => invoke('set_server_note', { address, text }),
  removeRecent: (address, game) => invoke('remove_recent', { address, game: game ?? null }),
  openWorkshopPage: (workshopId) => invoke('open_workshop_page', { workshopId }),
  getModPreviews: (workshopIds) => invoke('get_mod_previews', { workshopIds }),
  openDiscordInvite: (code) => invoke('open_discord_invite', { code }),
  showNotification: (title, body, join) => invoke('show_notification', { title, body, join: join ?? null }),
  openDlcStorePage: (dlc) => invoke('open_dlc_store_page', { dlc }),
  openIpDataCredit: (source) => invoke('open_ip_data_credit', { source }),
  getPlayerHistory: (game, id) => invoke('get_player_history', { game, id }),
  getRustMap: (size, seed) => invoke('get_rust_map', { size, seed }),
  openRustMap: (url) => invoke('open_rust_map', { url }),
  openServerLink: (url) => invoke('open_server_link', { url }),
  refreshServer: (address, queryPort, game) => invoke('refresh_server', { address, queryPort, game: game ?? null }),
  queryServer: (address, queryPort, game) => invoke('query_server', { address, queryPort: queryPort ?? null, game: game ?? null }),
  queryServers: (servers) => invoke('query_servers', { servers }),
  previewServer: (address) => invoke('preview_server', { address }),
  listInstalledMods: () => invoke('list_installed_mods'),
  getGameStatus: (game) => invoke('get_game_status', { game: game ?? null }),
  getFriends: (game) => invoke('get_friends', { game: game ?? null }),
  listSevenDaysWorlds: () => invoke('list_sevendays_worlds'),
  deleteSevenDaysWorlds: (ids) => invoke('delete_sevendays_worlds', { ids }),
  takeOpenRequest: () => invoke('take_open_request'),
  shareLink: (address, game) => invoke('share_link', { address, game: game ?? null }),
  takeDamagedMods: () => invoke('take_damaged_mods'),
  getSteamName: () => invoke('get_steam_name'),
  takeWhatsNew: () => invoke('take_whats_new'),
  downloadMods: (workshopIds) => invoke('download_mods', { workshopIds }),
  queueModDownloads: (workshopIds) => invoke('queue_mod_downloads', { workshopIds }),
  getDownloadProgress: (workshopIds) => invoke('get_download_progress', { workshopIds }),
  getDownloadEstimate: () => invoke('get_download_estimate'),
  getDownloadQueue: () => invoke('get_download_queue'),
  controlDownloads: (action, workshopId) => invoke('control_downloads', { action, workshopId: workshopId ?? null }),
  cancelDownloads: (workshopIds) => invoke('cancel_downloads', { workshopIds }),
  getNewSubscriptions: (workshopIds) => invoke('get_new_subscriptions', { workshopIds }),
  rememberServerDownloads: (address, workshopIds) => invoke('remember_server_downloads', { address, workshopIds }),
  getServerOnlyMods: (address) => invoke('get_server_only_mods', { address }),
  getServersWithOnlyMods: () => invoke('get_servers_with_only_mods'),
  unsubscribeMods: (workshopIds) => invoke('unsubscribe_mods', { workshopIds }),
  getModOverview: () => invoke('get_mod_overview'),
  checkMods: (workshopIds) => invoke('check_mods', { workshopIds }),
  openModFolder: (workshopId) => invoke('open_mod_folder', { workshopId }),
  joinServer: (request, game) => invoke('join_server', { request, game: game ?? null }),
  checkJoin: (host, port, queryPort, modIds) => invoke('check_join', { host, port, queryPort, modIds }),
  closeDayZ: () => invoke('close_dayz'),
  focusGame: (game) => invoke('focus_game', { game }),
  cancelGameStart: (game) => invoke('cancel_game_start', { game }),
  listProfiles: () => invoke('list_profiles'),
  cloneProfile: (sourceName, newName) => invoke('clone_profile', { sourceName, newName }),
  openProfilesFolder: () => invoke('open_profiles_folder'),
  openSteamDownloadSettings: () => invoke('open_steam_download_settings'),
  openLogFolder: () => invoke('open_log_folder'),
  openSevenDaysWorldsFolder: () => invoke('open_sevendays_worlds_folder'),
  discoverLocalServers: (includeLan) => invoke('discover_local_servers', { includeLan }),
  getSetupStatus: () => invoke('get_setup_status'),
  findDzsaImport: () => invoke('find_dzsa_import'),
  runDzsaImport: () => invoke('run_dzsa_import'),
  pickDzsaFolder: () => invoke('pick_dzsa_folder'),
  getUpdateStatus: () => invoke('get_update_status'),
  checkForUpdates: () => invoke('check_for_updates'),
  installUpdate: () => invoke('install_update'),
  openNexusPage: () => invoke('open_nexus_page'),
};

Object.defineProperty(window, 'gamehub', { value: Object.freeze(api), writable: false });

// A gamehub:// link was opened while GameHub runs: the interface asks takeOpenRequest() then.
void listen('open-request', () => window.dispatchEvent(new Event(OPEN_REQUEST_EVENT))).catch(() => undefined);
// DayZ closed and mods it ran with look damaged: the interface asks takeDamagedMods() then.
void listen('damaged-mods', () => window.dispatchEvent(new Event(DAMAGED_MODS_EVENT))).catch(() => undefined);
// The update status changed: the update card and the sidebar note read it at once.
void listen('update-status', () => window.dispatchEvent(new Event(UPDATE_STATUS_EVENT))).catch(() => undefined);
// Rust favourites just wiped: the interface words the Windows notice in the player's language.
void listen<RustWiped[]>('rust-wiped', (e) => window.dispatchEvent(new CustomEvent(RUST_WIPED_EVENT, { detail: e.payload }))).catch(() => undefined);
