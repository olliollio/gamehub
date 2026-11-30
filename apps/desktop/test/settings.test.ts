import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SettingsStore, salvageSettings } from '../src/main/settings';

const fav = (host: string, extra: Record<string, unknown> = {}) => ({ host, port: 2302, ...extra });

describe('SettingsStore', () => {
  it('starts with defaults when there is no file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'gh-settings-'));
    const store = new SettingsStore(dir);
    expect(store.get().favorites).toEqual([]);
    expect(existsSync(path.join(dir, 'settings.broken.json'))).toBe(false);
  });

  it('keeps valid favourites when one entry is broken, and keeps a copy of the file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'gh-settings-'));
    const file = path.join(dir, 'settings.json');
    const content = JSON.stringify({
      profileName: 'Survivor',
      windowed: 'yes',
      favorites: [fav('1.2.3.4'), fav('5.6.7.8', { name: 'x'.repeat(1000) }), fav('9.9.9.9')],
      notes: { '1.2.3.4:2302': 'good loot' },
    });
    writeFileSync(file, content);
    const s = new SettingsStore(dir).get();
    expect(s.favorites.map((f) => f.host)).toEqual(['1.2.3.4', '9.9.9.9']);
    expect(s.profileName).toBe('Survivor');
    expect(s.windowed).toBe(false);
    expect(s.notes).toEqual({ '1.2.3.4:2302': 'good loot' });
    expect(readFileSync(path.join(dir, 'settings.broken.json'), 'utf8')).toBe(content);
  });

  it('keeps a copy of a file that is not JSON at all', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'gh-settings-'));
    writeFileSync(path.join(dir, 'settings.json'), '{ broken');
    expect(new SettingsStore(dir).get().favorites).toEqual([]);
    expect(readFileSync(path.join(dir, 'settings.broken.json'), 'utf8')).toBe('{ broken');
  });
});

describe('salvageSettings', () => {
  it('returns defaults for anything that is not an object', () => {
    expect(salvageSettings('nonsense').favorites).toEqual([]);
    expect(salvageSettings(null).extraArgs).toBe('');
  });
});
