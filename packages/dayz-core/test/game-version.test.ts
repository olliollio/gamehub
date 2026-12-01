import { describe, expect, it } from 'vitest';
import { findVersionString, isVersionMismatch, normalizeGameVersion } from '../src/game-version.js';

/** A StringFileInfo entry the way Windows lays it out: key, zero padding, value. */
function entry(key: string, value: string): Buffer {
  const k = Buffer.from(`${key}\0`, 'utf16le');
  const pad = Buffer.alloc((4 - ((6 + k.length) % 4)) % 4);
  return Buffer.concat([Buffer.alloc(6), k, pad, Buffer.from(`${value}\0`, 'utf16le')]);
}

describe('game version', () => {
  it('reads ProductVersion from a version resource', () => {
    const rsrc = Buffer.concat([Buffer.alloc(10), entry('FileVersion', '1.30.164.423'), entry('ProductVersion', '1.30.164423.89')]);
    expect(findVersionString(rsrc, 'ProductVersion')).toBe('1.30.164423.89');
    expect(findVersionString(rsrc, 'FileVersion')).toBe('1.30.164.423');
    expect(findVersionString(rsrc, 'Missing')).toBeNull();
  });

  it('compares major.minor.build only', () => {
    expect(normalizeGameVersion('1.30.164423.89')).toBe('1.30.164423');
    expect(isVersionMismatch('1.30.164423', '1.30.164423.89')).toBe(false);
    expect(isVersionMismatch('1.30.164289', '1.30.164423')).toBe(true);
    expect(isVersionMismatch('1.29.163709', '1.30.164423')).toBe(true);
    expect(isVersionMismatch('', '1.30.164423')).toBe(false);
    expect(isVersionMismatch('1.30.164289', null)).toBe(false);
  });
});
