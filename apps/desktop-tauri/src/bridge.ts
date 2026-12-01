/**
 * `window.gamehub` for the Tauri build. The interface is the same one the Electron preload
 * provides (apps/desktop/src/shared/ipc.ts), so the UI runs unchanged.
 *
 * Migration in steps: what is already ported calls a Rust command; the rest answers with an
 * empty or "not yet" value so the UI stays usable. Ported: settings, Steam/DayZ paths, the server
 * list, pings, server details with mod status, installed mods, game status, Steam Workshop
 * (download queue, Mods page, unsubscribe, file check, download time estimate).
 */
import { invoke } from '@tauri-apps/api/core';
import type { GameHubApi, Result, UpdateStatus } from '../../desktop/src/shared/ipc';

const NOT_YET = 'Not available in the Tauri trial yet.';
const notYet = <T>(): Promise<Result<T>> => Promise.resolve({ ok: false, error: NOT_YET });
let appVersion = '';
const updateStatus = (): Promise<UpdateStatus> =>
  Promise.resolve({ state: 'disabled', currentVersion: appVersion, version: null, percent: null, error: 'Updates are off in the Tauri trial.', checkedAt: null });

const api: GameHubApi = {
  // --- Rust ---
  listGames: () => invoke('list_games'),
  listServers: (game) => invoke('list_servers', { game: game ?? 'dayz' }),
  startPingSweep: () => invoke('start_ping_sweep'),
  getPings: (since) => invoke('get_pings', { since: since ?? null }),
  getPingStatus: () => invoke('get_ping_status'),
  pingServer: (address, queryPort) => invoke('ping_server', { address, queryPort }),
  prioritizePings: (addresses) => invoke('prioritize_pings', { addresses }),
  getEnvironment: () => invoke('get_environment'),
  getSettings: () => invoke('get_settings'),
  updateSettings: (patch) => invoke('update_settings', { patch }),
  detectPaths: () => invoke('detect_paths'),
  pickFolder: (title) => invoke('pick_folder', { title }),
  toggleFavorite: (server) => invoke('toggle_favorite', { server }),
  setServerNote: (address, text) => invoke('set_server_note', { address, text }),
  removeRecent: (address) => invoke('remove_recent', { address }),
  openWorkshopPage: (workshopId) => invoke('open_workshop_page', { workshopId }),
  openDiscordInvite: (code) => invoke('open_discord_invite', { code }),
  refreshServer: (address, queryPort, game) => invoke('refresh_server', { address, queryPort, game: game ?? null }),
  queryServer: (address, queryPort, game) => invoke('query_server', { address, queryPort: queryPort ?? null, game: game ?? null }),
  queryServers: (servers) => invoke('query_servers', { servers }),
  listInstalledMods: () => invoke('list_installed_mods'),
  getGameStatus: () => invoke('get_game_status'),
  downloadMods: (workshopIds) => invoke('download_mods', { workshopIds }),
  queueModDownloads: (workshopIds) => invoke('queue_mod_downloads', { workshopIds }),
  getDownloadProgress: (workshopIds) => invoke('get_download_progress', { workshopIds }),
  getDownloadEstimate: () => invoke('get_download_estimate'),
  getDownloadQueue: () => invoke('get_download_queue'),
  controlDownloads: (action, workshopId) => invoke('control_downloads', { action, workshopId: workshopId ?? null }),
  cancelDownloads: (workshopIds) => invoke('cancel_downloads', { workshopIds }),
  unsubscribeMods: (workshopIds) => invoke('unsubscribe_mods', { workshopIds }),
  getModOverview: () => invoke('get_mod_overview'),
  checkMods: (workshopIds) => invoke('check_mods', { workshopIds }),
  openModFolder: (workshopId) => invoke('open_mod_folder', { workshopId }),

  // --- Not ported yet (later steps of the migration) ---
  joinServer: () => notYet(),
  listProfiles: () => Promise.resolve({ profilesDir: '', profiles: [] }),
  cloneProfile: () => notYet(),
  openProfilesFolder: () => Promise.resolve(),
  discoverLocalServers: () => Promise.resolve([]),
  getSetupStatus: () => Promise.resolve({ problems: [], report: '' }),
  closeDayZ: () => notYet(),
  getUpdateStatus: updateStatus,
  checkForUpdates: updateStatus,
  installUpdate: () => Promise.resolve(false),
  findDzsaImport: () => Promise.resolve({ found: false, dir: null, favourites: 0, recent: 0, importedAt: null }),
  runDzsaImport: () => Promise.resolve({ favourites: 0, recent: 0, skipped: 0 }),
  pickDzsaFolder: () => Promise.resolve({ status: 'canceled' }),
};

void api.getEnvironment().then((env) => {
  appVersion = env.appVersion;
});

Object.defineProperty(window, 'gamehub', { value: Object.freeze(api), writable: false });
