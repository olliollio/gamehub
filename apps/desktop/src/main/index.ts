import { app, BrowserWindow, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import log from 'electron-log/main';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { channel, type ApiMethod } from '../shared/ipc';
import { GameHubService } from './service';
import { SettingsStore, schemas } from './settings';

// Test hook: isolated profile for automated smoke tests.
if (process.env['GAMEHUB_USER_DATA']) app.setPath('userData', process.env['GAMEHUB_USER_DATA']);

log.initialize();
log.transports.file.level = 'info';
Object.assign(console, log.functions);

const devServerUrl = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined;
const rendererFile = path.join(__dirname, '../renderer/index.html');
const rendererUrl = devServerUrl ?? pathToFileURL(rendererFile).toString();

let mainWindow: BrowserWindow | null = null;
let serviceRef: GameHubService | null = null;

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
const ids = z.array(id).max(500);

/** Argument schemas per API method; every IPC call is validated before it reaches the service. */
const argSchemas: Record<ApiMethod, z.ZodTuple> = {
  listServers: z.tuple([]),
  startPingSweep: z.tuple([]),
  getPings: z.tuple([]),
  refreshServer: z.tuple([z.string().max(300), z.number().int().min(1).max(65535)]),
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
      })
      .partial()
      .strict(),
  ]),
  detectPaths: z.tuple([]),
  pickFolder: z.tuple([z.string().max(100)]),
  queryServer: z.tuple([z.string().max(300), z.number().int().min(1).max(65535).optional()]),
  queryServers: z.tuple([z.array(schemas.savedServer).max(500)]),
  listInstalledMods: z.tuple([]),
  downloadMods: z.tuple([ids]),
  getDownloadProgress: z.tuple([ids]),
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
  ]),
  getGameStatus: z.tuple([]),
  toggleFavorite: z.tuple([schemas.savedServer]),
  openWorkshopPage: z.tuple([id]),
};

function registerIpc(service: GameHubService): void {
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
      const fn = service[method] as (...a: unknown[]) => unknown;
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
    backgroundColor: '#0e0f0d',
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

async function start(): Promise<void> {
  const store = new SettingsStore(app.getPath('userData'));
  const service = new GameHubService(store, log, () => mainWindow);
  serviceRef = service;
  service.initialise();
  registerIpc(service);

  mainWindow = createWindow();
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  log.info('[App] started', app.getVersion());
}

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => serviceRef?.dispose());
