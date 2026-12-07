import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { SERVER_REGIONS, type ServerRegion } from '@gamehub/dayz-core';
import type { Logger } from '@gamehub/dayz-core';

/*
 * Server region from the server's IP address, for the region filter in the app.
 *
 * Source: DB-IP "IP to City Lite" (https://db-ip.com, CC BY 4.0: attribution "IP Geolocation by
 * DB-IP"), downloaded once a month by this service. Only servers' addresses are looked up, in
 * memory: no player data, and no outside service per request.
 *
 * The CSV (~130 MB packed) is read once and folded into a small table of IPv4 ranges with their
 * region (a few hundred thousand ranges, a few MB), kept in the data folder so a restart needs no
 * download.
 */

/** Countries grouped with Russia: the CIS (without Ukraine, which plays on EU servers). */
const CIS = new Set(['RU', 'BY', 'KZ', 'KG', 'TJ', 'TM', 'UZ', 'AM', 'AZ', 'MD', 'GE']);
/** Countries outside the European continent code that play on EU servers. */
const EU_EXTRA = new Set(['TR', 'CY']);
/** North America is split into east and west at this longitude (roughly Denver / Dallas). */
const US_SPLIT_LONGITUDE = -100;

/** Region of one DB-IP row: continent code, country code and longitude. Null when none fits (Antarctica, unknown). */
export function regionFor(continent: string, country: string, longitude: number): ServerRegion | null {
  if (CIS.has(country)) return 'ru';
  if (EU_EXTRA.has(country)) return 'eu';
  switch (continent) {
    case 'EU':
      return 'eu';
    case 'AS':
      return 'asia';
    case 'OC':
      return 'oce';
    case 'AF':
      return 'af';
    case 'SA':
      return 'sa';
    case 'NA':
      // Central America and the Caribbean play closer to South America's servers than to the US ones.
      if (country !== 'US' && country !== 'CA' && country !== 'MX' && country !== 'PR') return 'sa';
      if (!Number.isFinite(longitude)) return 'us-east';
      return longitude <= US_SPLIT_LONGITUDE ? 'us-west' : 'us-east';
    default:
      return null;
  }
}

const ipv4ToInt = (ip: string): number | null => {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
};

const CODE = new Map<ServerRegion, number>(SERVER_REGIONS.map((r, i) => [r, i + 1]));

/** IPv4 ranges with their region, sorted; lookup by binary search. */
export class RegionTable {
  constructor(
    readonly starts: Uint32Array,
    readonly ends: Uint32Array,
    readonly codes: Uint8Array,
    /** Month of the DB-IP file it was built from (`2026-12`). */
    readonly month: string,
  ) {}

  get size(): number {
    return this.starts.length;
  }

  lookup(ip: string): ServerRegion | null {
    const n = ipv4ToInt(ip);
    if (n === null) return null;
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (this.starts[mid]! > n) hi = mid - 1;
      else if (this.ends[mid]! < n) lo = mid + 1;
      else return SERVER_REGIONS[this.codes[mid]! - 1] ?? null;
    }
    return null;
  }

  /** Small binary file: "GHRG", month (7 bytes), count, then starts, ends, codes. */
  toBuffer(): Buffer {
    const n = this.starts.length;
    const buf = Buffer.alloc(4 + 7 + 4 + n * 9);
    buf.write('GHRG', 0, 'ascii');
    buf.write(this.month.padEnd(7).slice(0, 7), 4, 'ascii');
    buf.writeUInt32LE(n, 11);
    let o = 15;
    for (let i = 0; i < n; i++, o += 4) buf.writeUInt32LE(this.starts[i]!, o);
    for (let i = 0; i < n; i++, o += 4) buf.writeUInt32LE(this.ends[i]!, o);
    for (let i = 0; i < n; i++) buf[o++] = this.codes[i]!;
    return buf;
  }

  static fromBuffer(buf: Buffer): RegionTable | null {
    if (buf.length < 15 || buf.toString('ascii', 0, 4) !== 'GHRG') return null;
    const month = buf.toString('ascii', 4, 11).trim();
    const n = buf.readUInt32LE(11);
    if (buf.length !== 15 + n * 9) return null;
    const starts = new Uint32Array(n);
    const ends = new Uint32Array(n);
    const codes = new Uint8Array(n);
    let o = 15;
    for (let i = 0; i < n; i++, o += 4) starts[i] = buf.readUInt32LE(o);
    for (let i = 0; i < n; i++, o += 4) ends[i] = buf.readUInt32LE(o);
    for (let i = 0; i < n; i++) codes[i] = buf[o++]!;
    return new RegionTable(starts, ends, codes, month);
  }
}

/** Builds the table from DB-IP City Lite CSV lines (`start,end,continent,country,state,city,lat,lon`). IPv6 rows are skipped. */
export async function buildRegionTable(lines: AsyncIterable<string>, month: string): Promise<RegionTable> {
  const starts: number[] = [];
  const ends: number[] = [];
  const codes: number[] = [];
  for await (const line of lines) {
    // The first four fields never hold commas; state and city may (quoted), so the longitude is read from the end.
    const c1 = line.indexOf(',');
    if (c1 < 0 || line.lastIndexOf(':', c1) >= 0) continue;
    const fields = line.split(',', 4);
    if (fields.length < 4) continue;
    const start = ipv4ToInt(fields[0]!);
    const end = ipv4ToInt(fields[1]!);
    if (start === null || end === null || end < start) continue;
    const longitude = Number(line.slice(line.lastIndexOf(',') + 1));
    const region = regionFor(fields[2]!.replace(/"/g, ''), fields[3]!.replace(/"/g, ''), longitude);
    if (!region) continue;
    const code = CODE.get(region)!;
    const last = starts.length - 1;
    // Neighbouring ranges of the same region become one: this is what keeps the table small.
    if (last >= 0 && codes[last] === code && ends[last]! + 1 >= start) {
      if (end > ends[last]!) ends[last] = end;
      continue;
    }
    if (last >= 0 && start <= ends[last]!) continue; // overlapping or unsorted row: the file is sorted, skip oddities
    starts.push(start);
    ends.push(end);
    codes.push(code);
  }
  return new RegionTable(Uint32Array.from(starts), Uint32Array.from(ends), Uint8Array.from(codes), month);
}

const FILE = 'geo-regions.bin';
const monthOf = (d: Date): string => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

export interface GeoOptions {
  dataDir: string;
  log: Logger;
  /** Download address with `{month}` for `2026-12` (default: DB-IP's free download). */
  urlTemplate?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

const DEFAULT_URL = 'https://download.db-ip.com/free/dbip-city-lite-{month}.csv.gz';

/**
 * Keeps the region table: loaded from the data folder at start, downloaded when missing, and
 * replaced once DB-IP publishes a new month. `onChange` runs whenever a new table is in place.
 */
export class GeoRegions {
  private table: RegionTable | null = null;
  private busy = false;

  constructor(
    private readonly options: GeoOptions,
    private readonly onChange: () => void = () => {},
  ) {}

  get current(): RegionTable | null {
    return this.table;
  }

  lookup(ip: string): ServerRegion | null {
    return this.table?.lookup(ip) ?? null;
  }

  loadCached(): void {
    const file = path.join(this.options.dataDir, FILE);
    if (!existsSync(file)) return;
    try {
      this.table = RegionTable.fromBuffer(readFileSync(file));
      if (this.table) this.options.log.info(`[geo] ${this.table.size} ranges from ${this.table.month} (cached)`);
    } catch {
      this.table = null;
    }
  }

  /** Downloads this month's file when the table is older (or last month's when this month's is not out yet). */
  async update(): Promise<void> {
    if (this.busy) return;
    const now = this.options.now?.() ?? new Date();
    const thisMonth = monthOf(now);
    if (this.table?.month === thisMonth) return;
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const months = this.table ? [thisMonth] : [thisMonth, monthOf(prev)];
    this.busy = true;
    try {
      for (const month of months) {
        const table = await this.download(month);
        if (!table) continue;
        this.table = table;
        this.save(table);
        this.options.log.info(`[geo] ${table.size} ranges from DB-IP ${month}`);
        this.onChange();
        return;
      }
    } finally {
      this.busy = false;
    }
  }

  private async download(month: string): Promise<RegionTable | null> {
    const url = (this.options.urlTemplate ?? DEFAULT_URL).replace('{month}', month);
    try {
      const res = await (this.options.fetchImpl ?? fetch)(url, { signal: AbortSignal.timeout(10 * 60_000) });
      if (res.status === 404) return null; // not published yet
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const lines = createInterface({ input: Readable.fromWeb(res.body as import('node:stream/web').ReadableStream).pipe(createGunzip()), crlfDelay: Infinity });
      const table = await buildRegionTable(lines, month);
      // A cut-off download would leave most of the world without a region: keep the old table then.
      if (table.size < 1000) throw new Error(`only ${table.size} ranges`);
      return table;
    } catch (err) {
      this.options.log.warn(`[geo] download of ${month} failed:`, (err as Error).message);
      return null;
    }
  }

  private save(table: RegionTable): void {
    try {
      mkdirSync(this.options.dataDir, { recursive: true });
      const file = path.join(this.options.dataDir, FILE);
      writeFileSync(`${file}.tmp`, table.toBuffer());
      renameSync(`${file}.tmp`, file);
    } catch (err) {
      this.options.log.warn('[geo] could not save the table:', (err as Error).message);
    }
  }
}

/** For tests and tools: builds a table from a local CSV(.gz) file. */
export async function regionTableFromFile(file: string, month = 'local'): Promise<RegionTable> {
  statSync(file);
  const stream = createReadStream(file);
  const input = file.endsWith('.gz') ? stream.pipe(createGunzip()) : stream;
  return buildRegionTable(createInterface({ input, crlfDelay: Infinity }), month);
}
