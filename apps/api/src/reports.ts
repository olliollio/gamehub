import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

/**
 * Mod lists reported by the desktop app and the seed script.
 *
 * Where the host blocks outgoing UDP (Mittwald), the service cannot ask DayZ servers for their mods.
 * The players' PCs can: the app reports what it read, the service checks the reports and passes
 * them on to everyone in the server list. How much a report is trusted is decided in the store
 * (`ServerStore.reportMods`); this file only reads and limits what arrives.
 */

export interface ModReport {
  /** `ip:gamePort`, as in the server list. */
  address: string;
  queryPort: number;
  mods: Array<{ workshopId: string; name: string }>;
  incomplete: boolean;
  passwordProtected: boolean | null;
  /** A2S_PLAYER session lengths; only taken from the seed script (bot check). */
  playerTimes: number[] | null;
}

export const MAX_REPORTS_PER_REQUEST = 200;
/** DayZ servers send at most ~120 mods (most 10–30); more is not a real list. */
export const MAX_MODS = 300;
/** Upper bound for one request body. 200 reports with 120 named mods each stay below it. */
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

const ADDRESS = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/;
const WORKSHOP_ID = /^\d{1,20}$/;
/** Workshop ids are 64-bit; Steam refuses a whole lookup that contains a larger number. */
const MAX_WORKSHOP_ID = 2n ** 64n - 1n;

const port = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 65535 ? v : null);

/** Mod names are shown in the app: one line, no control characters, limited length. */
const cleanName = (v: unknown): string =>
  typeof v === 'string'
    ? v
        .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200)
    : '';

function parseReport(raw: unknown): ModReport | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const address = typeof r.address === 'string' ? r.address : '';
  const m = address.match(ADDRESS);
  if (!m || !port(Number(m[2])) || m[1]!.split('.').some((o) => Number(o) > 255)) return null;
  const queryPort = port(r.queryPort);
  if (!queryPort || !Array.isArray(r.mods) || r.mods.length > MAX_MODS) return null;
  const mods: ModReport['mods'] = [];
  const seen = new Set<string>();
  for (const entry of r.mods) {
    if (typeof entry !== 'object' || entry === null) return null;
    const e = entry as Record<string, unknown>;
    const id = typeof e.workshopId === 'string' ? e.workshopId : '';
    if (!/^\d+$/.test(id)) return null;
    // Servers also list mods that are not on the Workshop (id 0, or bytes that are no id): players
    // cannot download those, so they are left out, as is a mod named twice.
    if (!WORKSHOP_ID.test(id) || id === '0' || BigInt(id) > MAX_WORKSHOP_ID || seen.has(id)) continue;
    seen.add(id);
    mods.push({ workshopId: id, name: cleanName(e.name) });
  }
  const times = Array.isArray(r.playerTimes) ? r.playerTimes : null;
  const playerTimes = times && times.length <= 500 && times.every((t) => typeof t === 'number' && Number.isFinite(t) && t >= 0) ? (times as number[]) : null;
  return {
    address,
    queryPort,
    mods,
    incomplete: r.incomplete === true,
    passwordProtected: typeof r.passwordProtected === 'boolean' ? r.passwordProtected : null,
    playerTimes,
  };
}

/** Reads a request body. `null` when it is not a report batch at all; broken entries are counted. */
export function parseReports(body: unknown): { reports: ModReport[]; invalid: number } | null {
  if (typeof body !== 'object' || body === null || !Array.isArray((body as { reports?: unknown }).reports)) return null;
  const list = (body as { reports: unknown[] }).reports;
  if (list.length > MAX_REPORTS_PER_REQUEST) return null;
  const reports: ModReport[] = [];
  let invalid = 0;
  for (const raw of list) {
    const r = parseReport(raw);
    if (r) reports.push(r);
    else invalid++;
  }
  return { reports, invalid };
}

/**
 * The network a client is in: IPv4 /24, IPv6 /48. Several PCs (or addresses) of one person mostly
 * share it, so they count as one reporter when reports need confirming by someone else.
 */
export function networkOf(ip: string): string {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (isIP(v4) === 4) return v4.split('.').slice(0, 3).join('.');
  if (isIP(ip) === 6) {
    // Expand "::" so the first three groups are the real ones.
    const [head = '', tail = ''] = ip.toLowerCase().split('::');
    const left = head ? head.split(':') : [];
    const right = tail ? tail.split(':') : [];
    const groups = ip.includes('::') ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
    return groups.slice(0, 3).join(':');
  }
  return ip;
}

/**
 * Who reported: a salted hash of the network, never the address itself. The salt only lives in
 * memory, so nothing in the snapshot can be traced back to a player.
 */
export class ReporterIds {
  private readonly salt = randomBytes(16);

  id(ip: string): string {
    return createHash('sha256').update(this.salt).update(networkOf(ip)).digest('base64url').slice(0, 16);
  }
}

/** Server entries one reporter may send per hour. The app sends a few hundred at most. */
export const REPORTS_PER_HOUR = 3000;

export class ReportQuota {
  private readonly used = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit = REPORTS_PER_HOUR,
    private readonly now: () => number = Date.now,
  ) {}

  /** Takes `n` entries from the reporter's hour; false (and nothing taken) when that is too many. */
  take(reporter: string, n: number): boolean {
    const t = this.now();
    let bucket = this.used.get(reporter);
    if (!bucket || bucket.resetAt <= t) {
      bucket = { count: 0, resetAt: t + 3_600_000 };
      this.used.set(reporter, bucket);
      if (this.used.size > 50_000) for (const [k, b] of this.used) if (b.resetAt <= t) this.used.delete(k);
    }
    if (bucket.count + n > this.limit) return false;
    bucket.count += n;
    return true;
  }
}

/** The seed script's key (SEED_TOKEN), compared in constant time. */
export function isSeedToken(header: string | string[] | undefined, token: string | null): boolean {
  if (!token || typeof header !== 'string') return false;
  const given = header.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}
