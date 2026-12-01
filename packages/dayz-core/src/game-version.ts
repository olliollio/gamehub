import { closeSync, openSync, readSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * DayZ version of the installed client, in the form servers report it (`1.30.164423`).
 * Read from the ProductVersion string in DayZ_x64.exe's version resource (`1.30.164423.89`),
 * so no process has to be started. Null when the file is missing or has no version resource.
 */
export function readDayZVersion(dayzDir: string): string | null {
  const version = readExeProductVersion(path.join(dayzDir, 'DayZ_x64.exe'));
  return version ? normalizeGameVersion(version) : null;
}

/** `1.30.164423.89` → `1.30.164423` (major.minor.build); null for anything else. */
export function normalizeGameVersion(version: string): string | null {
  const m = version.trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}` : null;
}

/**
 * True when a server reports a different DayZ build than the client. DayZ usually refuses such
 * a join ("version mismatch"). Unknown or unreadable versions never count as a mismatch.
 */
export function isVersionMismatch(serverVersion: string | null | undefined, localVersion: string | null | undefined): boolean {
  const server = serverVersion ? normalizeGameVersion(serverVersion) : null;
  const local = localVersion ? normalizeGameVersion(localVersion) : null;
  return !!server && !!local && server !== local;
}

const cache = new Map<string, { mtimeMs: number; version: string | null }>();

/** ProductVersion of a Windows executable; cached per file until it changes on disk. */
export function readExeProductVersion(file: string): string | null {
  let mtimeMs: number;
  try {
    mtimeMs = statSync(file).mtimeMs;
  } catch {
    return null;
  }
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === mtimeMs) return hit.version;
  let version: string | null = null;
  try {
    const rsrc = readResourceSection(file);
    version = rsrc ? (findVersionString(rsrc, 'ProductVersion') ?? findVersionString(rsrc, 'FileVersion')) : null;
  } catch {
    version = null;
  }
  cache.set(file, { mtimeMs, version });
  return version;
}

/** Raw bytes of the PE file's `.rsrc` section (only that part is read, not the whole exe). */
function readResourceSection(file: string): Buffer | null {
  const fd = openSync(file, 'r');
  try {
    const read = (pos: number, len: number): Buffer => {
      const buf = Buffer.alloc(len);
      const n = readSync(fd, buf, 0, len, pos);
      return buf.subarray(0, n);
    };
    const dos = read(0, 64);
    if (dos.length < 64 || dos.toString('latin1', 0, 2) !== 'MZ') return null;
    const peOffset = dos.readUInt32LE(0x3c);
    const coff = read(peOffset, 24);
    if (coff.length < 24 || coff.toString('latin1', 0, 4) !== 'PE\0\0') return null;
    const sections = coff.readUInt16LE(6);
    const optionalSize = coff.readUInt16LE(20);
    const table = read(peOffset + 24 + optionalSize, sections * 40);
    for (let i = 0; i < sections && (i + 1) * 40 <= table.length; i++) {
      const s = table.subarray(i * 40, i * 40 + 40);
      if (s.toString('latin1', 0, 8).replace(/\0+$/, '') !== '.rsrc') continue;
      const size = s.readUInt32LE(16);
      const offset = s.readUInt32LE(20);
      // Version resources are small; a sane upper bound keeps a broken header from reading gigabytes.
      return size > 0 && size < 64 * 1024 * 1024 ? read(offset, size) : null;
    }
    return null;
  } finally {
    closeSync(fd);
  }
}

/** Value of a StringFileInfo entry (`ProductVersion`, `FileVersion`) in a version resource. */
export function findVersionString(rsrc: Buffer, key: string): string | null {
  const needle = Buffer.from(`${key}\0`, 'utf16le');
  let at = rsrc.indexOf(needle);
  while (at !== -1 && at % 2 !== 0) at = rsrc.indexOf(needle, at + 1);
  if (at === -1) return null;
  let pos = at + needle.length;
  // Zero padding up to the next 4-byte boundary, then the value as a null-terminated UTF-16 string.
  while (pos + 1 < rsrc.length && rsrc.readUInt16LE(pos) === 0 && pos < at + needle.length + 4) pos += 2;
  let end = pos;
  while (end + 1 < rsrc.length && rsrc.readUInt16LE(end) !== 0 && end - pos < 128) end += 2;
  const value = rsrc.toString('utf16le', pos, end).trim();
  return value || null;
}
