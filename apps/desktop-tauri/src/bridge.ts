/**
 * `window.gamehub` for the Tauri build. The interface is the same one the Electron preload
 * provides (apps/desktop/src/shared/ipc.ts), so the UI runs unchanged.
 *
 * Migration in steps: what is already ported calls a Rust command; the rest answers with an
 * empty or "not yet" value so the UI stays usable. Ported: settings, Steam/DayZ paths, the server
 * list, pings, server details with mod status, favourites status, installed mods, game status.
 */
import { invoke } from '@tauri-apps/api/core';
import type { DownloadQueueView, GameHubApi, Result, UpdateStatus } from '../../desktop/src/shared/ipc';

const NOT_YET = 'Not available in the Tauri trial yet.';
const notYet = <T>(): Promise<Result<T>> => Promise.resolve({ ok: false, error: NOT_YET });
const emptyQueue = (): Promise<DownloadQueueView> =>
  Promise.resolve({ items: [], active: 0, queued: 0, failed: 0, bytesRemaining: 0, speed: 0, steamReady: false });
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

  // --- Not ported yet (later steps of the migration) ---
  downloadMods: () => notYet(),
  getDownloadProgress: () => Promise.resolve([]),
  getDownloadEstimate: () => Promise.resolve({ averageBytesPerSecond: null, source: null, liveBytesPerSecond: 0 }),
  joinServer: () => notYet(),
  getModOverview: () => Promise.resolve({ mods: [], totalSize: 0, updateCheckFailed: false, steamReady: false, usageSince: Date.now() }),
  getDownloadQueue: emptyQueue,
  controlDownloads: emptyQueue,
  queueModDownloads: () => notYet(),
  unsubscribeMods: () => notYet(),
  checkMods: () => Promise.resolve([]),
  openModFolder: () => Promise.resolve(),
  listProfiles: () => Promise.resolve({ profilesDir: '', profiles: [] }),
  cloneProfile: () => notYet(),
  openProfilesFolder: () => Promise.resolve(),
  discoverLocalServers: () => Promise.resolve([]),
  getSetupStatus: () => Promise.resolve({ problems: [], report: '' }),
  closeDayZ: () => notYet(),
  cancelDownloads: emptyQueue,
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
