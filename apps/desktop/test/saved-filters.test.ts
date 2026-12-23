import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MAX_PING, readFilter, writeFilter } from '../src/renderer/src/lib/saved-filters';

const RUST = { wipedWithinDays: 0, team: 'any', region: 'any' };
let stored: Record<string, string>;

describe('saved filters', () => {
  beforeEach(() => {
    stored = {};
    vi.stubGlobal('localStorage', { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => void (stored[k] = v) });
  });

  it('start with a ping limit of 150 ms, and "Any ping" stays once picked', () => {
    expect(readFilter('dayz', 'maxPing', DEFAULT_MAX_PING)).toBe(150);
    writeFilter('dayz', 'maxPing', 0, DEFAULT_MAX_PING);
    expect(readFilter('dayz', 'maxPing', DEFAULT_MAX_PING)).toBe(0);
  });

  it('are kept per game', () => {
    writeFilter('dayz', 'map', 'enoch', 'all');
    writeFilter('rust', 'filter', { ...RUST, team: 'duo' }, RUST);
    writeFilter('rust', 'hideFull', true, false);
    expect(readFilter('dayz', 'map', 'all')).toBe('enoch');
    expect(readFilter('dayz', 'hideFull', false)).toBe(false);
    expect(readFilter('rust', 'hideFull', false)).toBe(true);
    expect(readFilter('rust', 'filter', RUST)).toEqual({ ...RUST, team: 'duo' });
  });

  it('store only what differs from the default', () => {
    writeFilter('dayz', 'requiredMods', ['1559212036'], []);
    writeFilter('dayz', 'maxPing', DEFAULT_MAX_PING, DEFAULT_MAX_PING);
    expect(JSON.parse(stored['gamehub.filters']!)).toEqual({ dayz: { requiredMods: ['1559212036'] } });
    writeFilter('dayz', 'requiredMods', [], []);
    expect(JSON.parse(stored['gamehub.filters']!)).toEqual({ dayz: {} });
  });

  it('fall back to the default for values of another shape and unreadable data', () => {
    stored['gamehub.filters'] = JSON.stringify({ dayz: { maxPing: 'fast', requiredMods: [1] }, rust: { filter: { team: 'duo', region: 5, gone: true } } });
    expect(readFilter('dayz', 'maxPing', 150)).toBe(150);
    expect(readFilter('dayz', 'requiredMods', [] as string[])).toEqual([]);
    expect(readFilter('rust', 'filter', RUST)).toEqual({ ...RUST, team: 'duo' });
    stored['gamehub.filters'] = '{oops';
    expect(readFilter('dayz', 'map', 'all')).toBe('all');
  });
});
