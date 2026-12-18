/**
 * 7 Days to Die publishes its server settings in the Steam list's `gametype` field as one base64
 * string: a row of integers, each written as a variable-length number whose first byte carries a
 * continue bit (0x80), a sign bit (0x40) and 6 value bits, every further byte 7 more value bits.
 *
 * Which number is which was worked out against the readable A2S rules of 36 busy servers
 * (Dec 2026, game V 3.5): every field below matched on (nearly) all of them. Version 2.x servers
 * write one extra number at the front, so the row is anchored on two values the Steam list also
 * has (game port and max players). A row that does not line up gives no info at all.
 */

/** Who may kill whom: 0 = nobody (PvE), 1 = allies only, 2 = strangers only, 3 = everyone. */
export type KillingMode = 0 | 1 | 2 | 3;

export interface SevenDaysServerInfo {
  /** In-game day the world is on (1 = a fresh world). */
  day: number | null;
  /** Hour of the in-game day, 0–23. */
  hour: number | null;
  killingMode: KillingMode | null;
  /** A horde night every this many days; 0 = off. */
  bloodMoonEvery: number | null;
  /** XP multiplier in percent (100 = default). */
  xp: number | null;
  /** Loot abundance in percent (100 = default). */
  loot: number | null;
  /** Real minutes one in-game day lasts. */
  dayLength: number | null;
  /** Map edge length in metres (8192 = 8k map). */
  worldSize: number | null;
  /** Land claim blocks per player. */
  landClaims: number | null;
  maxZombies: number | null;
  /** Easy Anti-Cheat on; null when not known (older game versions). */
  eac: boolean | null;
  password: boolean | null;
}

/** Positions in the row (game V 3.x; V 2.x is shifted by one). */
const F = {
  dayLength: 0,
  killingMode: 6,
  time: 7,
  loot: 10,
  maxZombies: 12,
  landClaims: 13,
  xp: 27,
  bloodMoonEvery: 31,
  port: 36,
  maxPlayers: 39,
  worldSize: 40,
  flags: 45,
} as const;
/** Bits of the last number (read as plain 7-bit groups), checked against A2S rules. */
const FLAG_PASSWORD = 1 << 7;
const FLAG_EAC = 1 << 9;

const TICKS_PER_DAY = 24_000;

function base64Bytes(text: string): Uint8Array | null {
  if (!text || text.length > 512 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
  const padded = text + '='.repeat((4 - (text.length % 4)) % 4);
  try {
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The row as signed numbers, plus each number's raw 7-bit value (for the flag bits). */
export function decodeSevenDaysRow(gametype: string): { values: number[]; raw: number[] } | null {
  const bytes = base64Bytes(gametype.trim());
  if (!bytes) return null;
  const values: number[] = [];
  const raw: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    let b = bytes[i++]!;
    const negative = (b & 0x40) !== 0;
    let value = b & 0x3f;
    let rawValue = b & 0x7f;
    let shift = 6;
    let rawShift = 7;
    while (b & 0x80) {
      if (i >= bytes.length || shift > 34) return null;
      b = bytes[i++]!;
      value += (b & 0x7f) * 2 ** shift;
      rawValue += (b & 0x7f) * 2 ** rawShift;
      shift += 7;
      rawShift += 7;
    }
    values.push(negative ? -value : value);
    raw.push(rawValue);
  }
  return { values, raw };
}

const within = (v: number | undefined, min: number, max: number): number | null => (v !== undefined && v >= min && v <= max ? v : null);

/**
 * Reads a server's settings from its Steam `gametype`. `gamePort` and `maxPlayers` (from the same
 * Steam entry) anchor the row; null when they are not found in it.
 */
export function parseSevenDaysTags(gametype: string | string[], gamePort: number, maxPlayers: number): SevenDaysServerInfo | null {
  const text = Array.isArray(gametype) ? gametype.join(',') : gametype;
  const row = decodeSevenDaysRow(text);
  if (!row) return null;
  const v = row.values;
  const offset = [0, 1, 2, 3].find((o) => v[F.port + o] === gamePort && v[F.maxPlayers + o] === maxPlayers);
  if (offset === undefined) return null;
  const at = (k: keyof typeof F) => v[F[k] + offset];
  const time = within(at('time'), 0, 1e10);
  const killing = at('killingMode');
  // Flag bits checked against A2S rules on V 3.x rows (46 numbers) and V 2.x rows (one more in front).
  const flags = v.length === 46 + offset ? row.raw[F.flags + offset] : undefined;
  return {
    day: time === null ? null : Math.floor(time / TICKS_PER_DAY) + 1,
    hour: time === null ? null : Math.floor((time % TICKS_PER_DAY) / 1000),
    killingMode: killing === 0 || killing === 1 || killing === 2 || killing === 3 ? killing : null,
    bloodMoonEvery: within(at('bloodMoonEvery'), 0, 1000),
    xp: within(at('xp'), 1, 100_000),
    loot: within(at('loot'), 1, 100_000),
    dayLength: within(at('dayLength'), 1, 10_000),
    worldSize: within(at('worldSize'), 1024, 100_000),
    landClaims: within(at('landClaims'), 0, 10_000),
    maxZombies: within(at('maxZombies'), 0, 100_000),
    eac: flags === undefined ? null : (flags & FLAG_EAC) !== 0,
    password: flags === undefined ? null : (flags & FLAG_PASSWORD) !== 0,
  };
}

/** "01.03.50" (Steam list) → "3.5", "01.02.06" → "2.6"; the string itself when it looks different. */
export function sevenDaysVersion(steamVersion: string): string {
  const m = steamVersion.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{1,2})$/);
  if (!m) return steamVersion.trim();
  const major = Number(m[2]);
  const minor = Number(m[3]);
  // The game counts 3.5 as "50" and 2.6 as "06".
  return `${major}.${minor >= 10 && minor % 10 === 0 ? minor / 10 : minor}`;
}

/** True when any killing is allowed (PvP); null when unknown. */
export function isPvp(info: SevenDaysServerInfo | null | undefined): boolean | null {
  return info?.killingMode == null ? null : info.killingMode !== 0;
}
