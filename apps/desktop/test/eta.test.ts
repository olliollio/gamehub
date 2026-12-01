import { describe, expect, it } from 'vitest';
import { downloadSeconds, formatWait, formatWaitShort } from '../src/renderer/src/lib/eta';
import { missingBytes } from '../src/main/server-list';
import { vi } from 'vitest';

vi.mock('electron', () => ({ app: { isPackaged: false }, net: { isOnline: () => true } }));

describe('download time estimates', () => {
  it('needs a speed', () => {
    expect(downloadSeconds(1000, null)).toBeNull();
    expect(downloadSeconds(10 * 1024 * 1024, 1024 * 1024)).toBe(10);
  });

  it('rounds like a person would', () => {
    expect(formatWait(20)).toBe('under 1 min');
    expect(formatWait(7.2 * 60)).toBe('about 8 min');
    expect(formatWait(33 * 60)).toBe('about 35 min');
    expect(formatWait(59 * 60)).toBe('about 55 min');
    expect(formatWait(130 * 60)).toBe('about 2 h 10 min');
    expect(formatWait(181 * 60)).toBe('about 3 h');
    expect(formatWaitShort(130 * 60)).toBe('2 h 10');
    expect(formatWaitShort(20)).toBe('<1 min');
  });

  it('adds up only missing mods and gives up on unknown sizes', () => {
    const installed = new Set(['1']);
    expect(missingBytes(['1', '2', '3'], installed, { '2': 100, '3': 50 })).toBe(150);
    expect(missingBytes(['1', '2', '3'], installed, { '2': 100 })).toBeNull();
    expect(missingBytes(['1'], installed, {})).toBe(0);
    expect(missingBytes(null, installed, {})).toBeNull();
  });
});
