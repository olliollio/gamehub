import type { RustServerInfo } from './rust.js';

/**
 * Rust wipes, worked out from what GameHub already knows (no outside data):
 *
 * - Force wipe: every month Facepunch's update wipes the maps of all servers, on the first
 *   Thursday at 19:00 London time (20:00 in Germany).
 * - A server's next wipe: its last wipe (`born` tag) plus its wipe cycle (^w/^b/^m), but never
 *   later than the next force wipe. Only an estimate: servers move their wipes.
 * - Blueprint wipe: only the server name says it ("BP wipe", "full wipe", "No BP wipes").
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The force wipe is shown as "now" for this long after it started (servers take a while to come back). */
export const FORCE_WIPE_NOW_MS = 2 * HOUR;

/** Hour of the day in London at a moment (0–23). */
function londonHour(at: number): number {
  const part = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: 'numeric', hourCycle: 'h23' }).formatToParts(at).find((p) => p.type === 'hour');
  return Number(part?.value ?? 19) % 24;
}

/** The force wipe of a month (0 = January): first Thursday, 19:00 London time. */
export function forceWipeOf(year: number, month: number): number {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const day = 1 + ((4 - first + 7) % 7);
  const utc19 = Date.UTC(year, month, day, 19);
  // 19:00 UTC is 20:00 in London during summer time: one hour earlier then.
  return utc19 - (londonHour(utc19) - 19) * HOUR;
}

/**
 * The next force wipe from `now`. One that started less than FORCE_WIPE_NOW_MS ago still counts
 * (it is "happening now"); pass 0 as `grace` for the next one strictly after now.
 */
export function nextForceWipe(now: number = Date.now(), grace: number = FORCE_WIPE_NOW_MS): number {
  const d = new Date(now);
  for (let i = 0; i < 3; i++) {
    const at = forceWipeOf(d.getUTCFullYear(), d.getUTCMonth() + i);
    if (at > now - grace) return at;
  }
  return forceWipeOf(d.getUTCFullYear(), d.getUTCMonth() + 3);
}

const CYCLE_DAYS = { weekly: 7, biweekly: 14 } as const;

/**
 * A server's next wipe.
 * - `estimate`: from its last wipe and its weekly/biweekly cycle.
 * - `force`: a monthly server, which wipes with the force wipe.
 * - `latest`: cycle unknown (or the last wipe too long ago to count on): at the latest with the force wipe.
 */
export interface NextWipe {
  at: number;
  kind: 'estimate' | 'force' | 'latest';
}

export function estimateNextWipe(info: Pick<RustServerInfo, 'lastWipe' | 'wipeCycle'> | null | undefined, now: number = Date.now()): NextWipe {
  const force = nextForceWipe(now, 0);
  const cycle = info?.wipeCycle;
  if (cycle === 'monthly') return { at: force, kind: 'force' };
  const last = info?.lastWipe;
  if ((cycle === 'weekly' || cycle === 'biweekly') && last && last <= now) {
    const period = CYCLE_DAYS[cycle] * DAY;
    // A server that missed two of its wipes does not follow its tag: no guess then.
    if (now - last <= 2 * period + DAY) {
      const steps = Math.max(1, Math.ceil((now - last) / period));
      const at = last + steps * period;
      return at < force ? { at, kind: 'estimate' } : { at: force, kind: 'force' };
    }
  }
  return { at: force, kind: 'latest' };
}

/**
 * What the server name says about blueprints: `true` for "BP wipe", "blueprint wipe", "full wipe(d)",
 * `false` for "No BP wipe(s)", null when it says nothing.
 */
export function blueprintWipeInName(name: string): boolean | null {
  if (/\bno\s*(?:bp|blueprints?)\s*-?\s*wipes?\b/i.test(name)) return false;
  if (/\b(?:bp|blueprints?)\s*-?\s*wiped?\b|\bfull\s*-?\s*wiped?\b/i.test(name)) return true;
  return null;
}
