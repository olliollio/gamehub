import { autoUpdater } from 'electron-updater';
import { app, BrowserWindow, ipcMain, session, shell, type IpcMainInvokeEvent } from 'electron';
import log from 'electron-log/main';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { defaultDzsaDirs } from '@gamehub/dayz-core';
import { GAME_IDS, type GameId } from '@gamehub/games';
import { DOWNLOAD_QUEUE_ACTIONS, channel, type ApiMethod, type JoinRequest } from '../shared/ipc';
import { createAdapters, type GameAdapter } from './games';
import { WINDOW_BACKGROUND } from '../shared/theme';
import { DzsaImporter } from './dzsa-import';
import { GameHubService } from './service';
import { SettingsStore, schemas } from './settings';
import { apiBaseUrl } from './server-list';
import { AppUpdater, updateFeedUrl } from './updater';

// Test hooks for automated smoke tests; development builds only, never in an installed GameHub.
const testEnv = (name: string): string | undefined => (app.isPackaged ? undefined : process.env[name] || undefined);
const testUserData = testEnv('GAMEHUB_USER_DATA');
if (testUserData) app.setPath('userData', testUserData);

log.initialize();
log.transports.file.level = 'info';
Object.assign(console, log.functions);

const devServerUrl = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined;
const rendererFile = path.join(__dirname, '../renderer/index.html');
const rendererUrl = devServerUrl ?? pathToFileURL(rendererFile).toString();

let mainWindow: BrowserWindow | null = null;
let serviceRef: GameHubService | null = null;
let updaterRef: AppUpdater | null = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.whenReady().then(start).catch((err) => log.error('[App] startup failed', err));
}

/** Only our own renderer may call the API – never a navigated or embedded page. */
function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url;
  if (!url) return false;
  return devServerUrl ? url.startsWith(devServerUrl) : url.split('#')[0] === rendererUrl;
}

const id = z.string().regex(/^\d{1,20}$/);
const gameId = z.enum(GAME_IDS as [GameId, ...GameId[]]);
const ids = z.array(id).max(500);

/** Argument schemas per API method; every IPC call is validated before it reaches the service. */
const argSchemas: Record<ApiMethod, z.ZodTuple> = {
  listGames: z.tuple([]),
  listServers: z.tuple([gameId.optional()]),
  startPingSweep: z.tuple([]),
  getPings: z.tuple([z.number().int().min(0).optional()]),
  getPingStatus: z.tuple([]),
  refreshServer: z.tuple([z.string().max(300), z.number().int().min(1).max(65535), gameId.optional()]),
  pingServer: z.tuple([z.string().max(300), z.number().int().min(1).max(65535)]),
  prioritizePings: z.tuple([z.array(z.string().max(300)).max(1000)]),
  getEnvironment: z.tuple([]),
  getSettings: z.tuple([]),
  updateSettings: z.tuple([
    z
      .object({
        steamPath: z.string().max(260).nullable(),
        dayzPath: z.string().max(260).nullable(),
        profileName: z.string().max(64),
        extraArgs: z.string().max(1000),
        windowed: z.boolean(),
        emptyWorld: z.boolean(),
      })
      .partial()
      .strict(),
  ]),
  detectPaths: z.tuple([]),
  pickFolder: z.tuple([z.string().max(100)]),
  queryServer: z.tuple([z.string().max(300), z.number().int().min(1).max(65535).optional(), gameId.optional()]),
  queryServers: z.tuple([z.array(schemas.savedServer).max(500)]),
  listInstalledMods: z.tuple([]),
  downloadMods: z.tuple([ids]),
  getDownloadProgress: z.tuple([ids]),
  getDownloadEstimate: z.tuple([]),
  joinServer: z.tuple([
    z
      .object({
        host: z.string().max(253),
        port: z.number().int().min(1).max(65535),
        queryPort: z.number().int().min(1).max(65535).optional(),
        name: z.string().max(256).optional(),
        modIds: ids,
        password: z.string().max(128).optional(),
      })
      .strict(),
    gameId.optional(),
  ]),
  getGameStatus: z.tuple([]),
  toggleFavorite: z.tuple([schemas.savedServer]),
  openWorkshopPage: z.tuple([id]),
  getModPreviews: z.tuple([ids]),
  openDiscordInvite: z.tuple([z.string().regex(/^[A-Za-z0-9-]{2,32}$/)]),
  getModOverview: z.tuple([]),
  getDownloadQueue: z.tuple([]),
  controlDownloads: z.tuple([z.enum(DOWNLOAD_QUEUE_ACTIONS), id.optional()]),
  queueModDownloads: z.tuple([ids]),
  unsubscribeMods: z.tuple([ids]),
  checkMods: z.tuple([ids]),
  openModFolder: z.tuple([id]),
  findDzsaImport: z.tuple([]),
  runDzsaImport: z.tuple([]),
  pickDzsaFolder: z.tuple([]),
  listProfiles: z.tuple([]),
  cloneProfile: z.tuple([z.string().min(1).max(64), z.string().min(1).max(64)]),
  openProfilesFolder: z.tuple([]),
  openLogFolder: z.tuple([]),
  discoverLocalServers: z.tuple([z.boolean()]),
  getSetupStatus: z.tuple([]),
  closeDayZ: z.tuple([]),
  cancelDownloads: z.tuple([ids]),
  setServerNote: z.tuple([z.string().min(3).max(300), z.string().max(500)]),
  removeRecent: z.tuple([z.string().min(3).max(300)]),
  getUpdateStatus: z.tuple([]),
  checkForUpdates: z.tuple([]),
  installUpdate: z.tuple([]),
};

/**
 * Game-specific calls go to the game's adapter; the game id is their optional last
 * argument (default DayZ). Everything else goes straight to the service.
 */
function gameRoutes(adapters: Partial<Record<GameId, GameAdapter>>): Partial<Record<ApiMethod, (args: unknown[]) => unknown>> {
  const pick = (game: unknown): GameAdapter => {
    const adapter = adapters[(game as GameId | undefined) ?? 'dayz'];
    if (!adapter) throw new Error(`Game not available: ${String(game)}`);
    return adapter;
  };
  return {
    listGames: () => Object.values(adapters).map((a) => a!.meta),
    listServers: ([game]) => pick(game).listServers(),
    queryServer: ([address, queryPort, game]) => pick(game).queryServer(address as string, queryPort as number | undefined),
    refreshServer: ([address, queryPort, game]) => pick(game).refreshServer(address as string, queryPort as number),
    joinServer: ([request, game]) => pick(game).join(request as JoinRequest),
  };
}

function registerIpc(service: GameHubService, extra: Partial<Record<ApiMethod, (args: unknown[]) => unknown>> = {}): void {
  const routes = { ...gameRoutes(createAdapters(service)), ...extra };
  for (const [method, schema] of Object.entries(argSchemas) as Array<[ApiMethod, z.ZodTuple]>) {
    ipcMain.handle(channel(method), async (event, ...args: unknown[]) => {
      if (!isTrustedSender(event)) {
        log.warn('[IPC] rejected call from', event.senderFrame?.url);
        throw new Error('Untrusted sender');
      }
      const parsed = schema.safeParse(args);
      if (!parsed.success) {
        log.warn(`[IPC] invalid arguments for ${method}`, parsed.error.issues);
        throw new Error(`Invalid arguments for ${method}`);
      }
      const route = routes[method];
      if (route) return route(parsed.data);
      const fn = (service as unknown as Record<string, (...a: unknown[]) => unknown>)[method];
      if (!fn) throw new Error(`No handler for ${method}`);
      return fn.apply(service, parsed.data);
    });
  }
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: WINDOW_BACKGROUND,
    title: 'GameHub',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win.show());

  // The window only ever shows our bundled UI. External links open in the browser or Steam.
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(rendererUrl.split('#')[0]!)) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/(steamcommunity\.com|store\.steampowered\.com)\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());

  if (devServerUrl) void win.loadURL(devServerUrl);
  else void win.loadFile(rendererFile);
  return win;
}

/** Browser permissions GameHub's own pages use: copying an address or report to the clipboard. */
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write']);

/** Camera, microphone, location, notifications and the like are refused without asking. */
function restrictPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => callback(ALLOWED_PERMISSIONS.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => ALLOWED_PERMISSIONS.has(permission));
}

async function start(): Promise<void> {
  restrictPermissions();
  const store = new SettingsStore(app.getPath('userData'));
  const service = new GameHubService(store, log, () => mainWindow);
  serviceRef = service;
  service.initialise();
  const dzsa = new DzsaImporter(
    store,
    log,
    app.getPath('userData'),
    testEnv('GAMEHUB_DZSA_DIR') ?? defaultDzsaDirs(app.getPath('documents')),
    (title) => service.pickFolder(title),
  );
  const updater = createUpdater();
  updaterRef = updater;
  registerIpc(service, {
    findDzsaImport: () => dzsa.preview(),
    runDzsaImport: () => dzsa.run(),
    pickDzsaFolder: () => dzsa.choose(),
    getUpdateStatus: () => updater.get(),
    checkForUpdates: () => updater.check(),
    installUpdate: () => updater.install(),
  });
  // While DayZ runs, scheduled update checks wait; a skipped one runs once the game is closed.
  updater.start(() => service.isPlaying);
  service.onPlayingChange((playing) => {
    if (!playing) updater.catchUp();
  });

  mainWindow = createWindow();
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  log.info('[App] started', app.getVersion());
}

/** Updates only run in installed builds that have an https server address baked in. */
function createUpdater(): AppUpdater {
  if (!app.isPackaged) return new AppUpdater(null, app.getVersion(), null, log, 'Updates are off in development builds.');
  const feed = updateFeedUrl(apiBaseUrl());
  autoUpdater.logger = log;
  return new AppUpdater(feed ? autoUpdater : null, app.getVersion(), feed, log);
}

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  updaterRef?.stop();
  serviceRef?.dispose();
});
