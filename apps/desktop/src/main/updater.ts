import type { UpdateStatus } from '../shared/ipc';

/** The part of electron-updater's autoUpdater GameHub uses (a fake in tests). */
export interface UpdaterBackend {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  setFeedURL(options: { provider: 'generic'; url: string }): void;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: string, listener: (...args: any[]) => void): unknown;
}

interface Logger {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
}

/** First check shortly after start, so it does not compete with the server list. */
const FIRST_CHECK_MS = 30_000;
/** Then every few hours for people who leave GameHub open. */
const CHECK_EVERY_MS = 6 * 60 * 60_000;

/**
 * Where installed builds look for updates: `<server list address>/updates/win/`. The VPS
 * serves the files electron-builder writes into apps/desktop/release there (latest.yml,
 * GameHub-Setup-x.y.z.exe and its .blockmap). Null disables updates.
 */
export function updateFeedUrl(apiBase: string | null): string | null {
  return apiBase && /^https:\/\//.test(apiBase) ? `${apiBase.replace(/\/+$/, '')}/updates/win/` : null;
}

/**
 * Background updates: checks the feed, downloads a newer version quietly and installs it
 * when GameHub closes, or right away when the player presses "Restart to update".
 * Every download is checked against the SHA-512 in latest.yml before it is run.
 */
export class AppUpdater {
  private status: UpdateStatus;
  private timer: NodeJS.Timeout | null = null;
  private first: NodeJS.Timeout | null = null;
  private postponed = false;

  constructor(
    private readonly backend: UpdaterBackend | null,
    currentVersion: string,
    private readonly feedUrl: string | null,
    private readonly logger: Logger,
    /** Why updates are off when there is no feed, shown in Settings. */
    disabledReason = 'Updates are not set up in this build.',
  ) {
    const enabled = !!backend && !!feedUrl;
    this.status = {
      state: enabled ? 'idle' : 'disabled',
      currentVersion,
      version: null,
      percent: null,
      error: enabled ? null : disabledReason,
      checkedAt: null,
    };
    if (!enabled) return;
    backend.autoDownload = true;
    backend.autoInstallOnAppQuit = true;
    backend.setFeedURL({ provider: 'generic', url: feedUrl });
    backend.on('checking-for-update', () => this.patch({ state: 'checking', error: null }));
    backend.on('update-not-available', () => this.patch({ state: 'up-to-date', checkedAt: Date.now() }));
    backend.on('update-available', (info: { version?: string }) =>
      this.patch({ state: 'downloading', version: info?.version ?? null, percent: 0, checkedAt: Date.now() }),
    );
    backend.on('download-progress', (p: { percent?: number }) => this.patch({ state: 'downloading', percent: Math.round(p?.percent ?? 0) }));
    backend.on('update-downloaded', (info: { version?: string }) =>
      this.patch({ state: 'ready', version: info?.version ?? this.status.version, percent: 100 }),
    );
    backend.on('error', (err: Error) => {
      this.logger.warn('[Update]', err?.message ?? err);
      // A download that is already complete stays installable.
      if (this.status.state !== 'ready') this.patch({ state: 'error', error: shortError(err), checkedAt: Date.now() });
    });
  }

  get(): UpdateStatus {
    return { ...this.status };
  }

  /**
   * Starts the background schedule. `hold`: scheduled checks (and with them the automatic
   * download) are skipped while it returns true, e.g. while DayZ runs; the next one catches up.
   */
  start(hold: () => boolean = () => false): void {
    if (this.status.state === 'disabled' || this.timer) return;
    const scheduled = () => {
      if (hold()) {
        this.postponed = true;
        this.logger.info('[Update] check postponed: DayZ is running');
        return;
      }
      this.postponed = false;
      void this.check();
    };
    this.first = setTimeout(scheduled, FIRST_CHECK_MS);
    this.timer = setInterval(scheduled, CHECK_EVERY_MS);
  }

  /** Runs a check that was postponed while the game ran (call when DayZ has closed). */
  catchUp(): void {
    if (!this.postponed) return;
    this.postponed = false;
    void this.check();
  }

  stop(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
    this.first = this.timer = null;
  }

  /** Checks now (the "Check for updates" button). Returns the status after the check. */
  async check(): Promise<UpdateStatus> {
    if (!this.backend || this.status.state === 'disabled') return this.get();
    if (this.status.state === 'checking' || this.status.state === 'downloading' || this.status.state === 'ready') return this.get();
    try {
      await this.backend.checkForUpdates();
    } catch (err) {
      this.logger.warn('[Update] check failed:', (err as Error).message);
      this.patch({ state: 'error', error: shortError(err as Error), checkedAt: Date.now() });
    }
    return this.get();
  }

  /** Closes GameHub, installs the downloaded version silently and starts it again. */
  install(): boolean {
    if (!this.backend || this.status.state !== 'ready') return false;
    this.logger.info('[Update] installing', this.status.version);
    this.backend.quitAndInstall(true, true);
    return true;
  }

  private patch(p: Partial<UpdateStatus>): void {
    this.status = { ...this.status, ...p };
  }
}

function shortError(err: Error | undefined): string {
  const msg = err?.message ?? String(err);
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|net::ERR_/i.test(msg)) return 'The update server could not be reached.';
  if (/404/.test(msg)) return 'No update information on the server yet.';
  if (/sha512|checksum/i.test(msg)) return 'The downloaded update was damaged and has been discarded.';
  return msg.split('\n')[0]!.slice(0, 200);
}
