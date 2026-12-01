import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { AppUpdater, updateFeedUrl, type UpdaterBackend } from '../src/main/updater';

const logger = { info: () => {}, warn: () => {} };

function fakeBackend(onCheck: (b: FakeBackend) => void = () => {}) {
  return new FakeBackend(onCheck);
}

class FakeBackend extends EventEmitter implements UpdaterBackend {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  feed: unknown = null;
  installed: [boolean | undefined, boolean | undefined] | null = null;
  constructor(private readonly onCheck: (b: FakeBackend) => void) {
    super();
  }
  setFeedURL(options: unknown) {
    this.feed = options;
  }
  async checkForUpdates() {
    this.emit('checking-for-update');
    this.onCheck(this);
    return null;
  }
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean) {
    this.installed = [isSilent, isForceRunAfter];
  }
}

describe('updateFeedUrl', () => {
  it('only uses https server addresses', () => {
    expect(updateFeedUrl('https://api.example.com/')).toBe('https://api.example.com/updates/win/');
    expect(updateFeedUrl('http://127.0.0.1:8787')).toBeNull();
    expect(updateFeedUrl(null)).toBeNull();
  });
});

describe('AppUpdater', () => {
  it('is disabled without a feed and never touches the backend', async () => {
    const backend = fakeBackend();
    const u = new AppUpdater(backend, '0.1.0', null, logger, 'off in dev');
    expect(u.get()).toMatchObject({ state: 'disabled', error: 'off in dev', currentVersion: '0.1.0' });
    expect(backend.feed).toBeNull();
    expect((await u.check()).state).toBe('disabled');
    expect(u.install()).toBe(false);
  });

  it('sets up the generic feed and downloads in the background', () => {
    const backend = fakeBackend();
    new AppUpdater(backend, '0.1.0', 'https://x/updates/win/', logger);
    expect(backend.feed).toEqual({ provider: 'generic', url: 'https://x/updates/win/' });
    expect(backend.autoDownload).toBe(true);
    expect(backend.autoInstallOnAppQuit).toBe(true);
  });

  it('walks through found, downloading and ready, then installs silently', async () => {
    const backend = fakeBackend((b) => b.emit('update-available', { version: '0.2.0' }));
    const u = new AppUpdater(backend, '0.1.0', 'https://x/updates/win/', logger);
    expect(u.install()).toBe(false);
    expect(await u.check()).toMatchObject({ state: 'downloading', version: '0.2.0', percent: 0 });
    backend.emit('download-progress', { percent: 41.6 });
    expect(u.get().percent).toBe(42);
    backend.emit('update-downloaded', { version: '0.2.0' });
    expect(u.get()).toMatchObject({ state: 'ready', version: '0.2.0' });
    // A later network error does not hide a finished download.
    backend.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
    expect(u.get().state).toBe('ready');
    expect(u.install()).toBe(true);
    expect(backend.installed).toEqual([true, true]);
  });

  it('reports up to date and readable errors', async () => {
    const backend = fakeBackend((b) => b.emit('update-not-available', {}));
    const u = new AppUpdater(backend, '0.1.0', 'https://x/updates/win/', logger);
    expect((await u.check()).state).toBe('up-to-date');
    backend.emit('error', new Error('getaddrinfo ENOTFOUND x'));
    expect(u.get()).toMatchObject({ state: 'error', error: 'The update server could not be reached.' });
  });

  it('runs the first check after a delay and stops cleanly', () => {
    vi.useFakeTimers();
    try {
      const backend = fakeBackend();
      const spy = vi.spyOn(backend, 'checkForUpdates');
      const u = new AppUpdater(backend, '0.1.0', 'https://x/updates/win/', logger);
      u.start();
      vi.advanceTimersByTime(29_000);
      expect(spy).not.toHaveBeenCalled();
      vi.advanceTimersByTime(2_000);
      expect(spy).toHaveBeenCalledTimes(1);
      u.stop();
      vi.advanceTimersByTime(7 * 60 * 60_000);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it('postpones scheduled checks while the game runs and catches up afterwards', () => {
    vi.useFakeTimers();
    try {
      const backend = fakeBackend();
      const spy = vi.spyOn(backend, 'checkForUpdates');
      const u = new AppUpdater(backend, '0.1.0', 'https://x/updates/win/', logger);
      let playing = true;
      u.start(() => playing);
      vi.advanceTimersByTime(31_000);
      expect(spy).not.toHaveBeenCalled();
      playing = false;
      u.catchUp();
      expect(spy).toHaveBeenCalledTimes(1);
      u.catchUp();
      expect(spy).toHaveBeenCalledTimes(1);
      u.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
