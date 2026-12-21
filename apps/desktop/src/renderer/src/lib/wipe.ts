import { t } from './i18n';
/**
 * Wipe and restart hints that server owners put into their server names ("WIPE 14.11",
 * "WIPED Nov 19th", "FRESH WIPE", "4h restarts"). DayZ itself does not report either, so this is
 * only shown where a name says it.
 */

export type WipeInfo =
  /** A wipe date was named; `at` is local midnight of that day. */
  | { kind: 'date'; at: number }
  /** "Fresh wipe", "WIPED", "wiped today" without a usable date. */
  | { kind: 'fresh'; today: boolean }
  /** "No wipe": the server keeps its world. */
  | { kind: 'never' };

const DAY = 86_400_000;
const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, mär: 3, apr: 4, may: 5, mai: 5, jun: 6, jul: 7, aug: 8, sep: 9, set: 9, oct: 10, okt: 10, out: 10, nov: 11, dec: 12, dez: 12,
};
/** English and German month names, plus the Portuguese "set"/"out" that Brazilian servers use. */
const MONTH = '(jan|feb|m[aä]r|apr|ma[yi]|jun|jul|aug|se[pt]|o[ck]t|out|nov|de[cz])[a-z]*\\.?';
const ORD = '(?:st|nd|rd|th)?';

/** Reads a wipe hint from a server name; null when the name says nothing about wipes. */
export function parseWipe(name: string, now = Date.now()): WipeInfo | null {
  const n = name.toLowerCase();
  if (/no[\s-]?wipes?\b|never[\s-]?wiped?\b|without[\s-]?wipe/.test(n)) return { kind: 'never' };
  const idx = n.search(/wipe/);
  if (idx < 0) return null;
  // The date sits right after the word ("WIPE 14.11") or just before it ("16.10.WIPE").
  const after = n.slice(idx, idx + 32);
  const before = n.slice(Math.max(0, idx - 12), idx);
  const date = findDate(after.replace(/^wiped?/, ''), now) ?? findDate(before, now, true);
  if (date !== null) return { kind: 'date', at: date };
  if (/\b(today|hoje|heute|сегодня)\b/.test(n)) return { kind: 'fresh', today: true };
  if (/fresh[\s-]?wipe|new[\s-]?wipe|\bwiped\b|\bjust[\s-]?wiped\b/.test(n)) return { kind: 'fresh', today: false };
  return null;
}

/** First date in a short piece of text, as local midnight; null when none fits. */
function findDate(text: string, now: number, atEnd = false): number | null {
  const anchor = atEnd ? '\\W*$' : '';
  const lead = atEnd ? '' : '^[^a-z0-9]*';
  let m = text.match(new RegExp(`${lead}(\\d{1,2})[./-](\\d{1,2})(?:[./-](\\d{2,4}))?(?!\\d)${anchor}`));
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const year = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null;
    const slash = !m[0].includes('.');
    // Day first. Only with "/" or "-" can it be US style ("11/20"): then both readings are tried
    // and the closer past date wins. "1.30" (a game version) is no date.
    const options: Array<[number, number]> = !slash || a > 12 ? [[a, b]] : b > 12 ? [[b, a]] : [[a, b], [b, a]];
    const dates = options.map(([d, mo]) => toDate(d, mo, year, now)).filter((x): x is number => x !== null);
    return dates.length ? Math.max(...dates) : null;
  }
  m = text.match(new RegExp(`${lead}(\\d{1,2})${ORD}\\s*${MONTH}${anchor}`));
  if (m) return toDate(Number(m[1]), MONTHS[m[2]!.slice(0, 3)]!, null, now);
  m = text.match(new RegExp(`${lead}${MONTH}\\s*(\\d{1,2})${ORD}(?!\\d)${anchor}`));
  if (m) return toDate(Number(m[2]), MONTHS[m[1]!.slice(0, 3)]!, null, now);
  return null;
}

/**
 * A plausible past wipe day. A date still ahead (a day of slack for time zones) is an announced
 * next wipe, not the last one, and one more than half a year back is likely a stale name: both null.
 */
function toDate(day: number, month: number, year: number | null, now: number): number | null {
  if (!month || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const today = new Date(now);
  const make = (y: number) => {
    const d = new Date(y, month - 1, day);
    return d.getMonth() === month - 1 ? d.getTime() : null;
  };
  let at = make(year ?? today.getFullYear());
  // Without a year, "20.12" read in early January means last December.
  if (at !== null && year === null && at > now + DAY) at = make(today.getFullYear() - 1);
  if (at === null || at > now + DAY || at < now - 183 * DAY) return null;
  return at;
}

/** Whole days since the wipe (0 = today). */
export function daysSince(at: number, now = Date.now()): number {
  const t = new Date(now);
  const midnight = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  return Math.max(0, Math.round((midnight - at) / DAY));
}

/** "Wiped 2 days ago", "Fresh wipe", "No wipes". */
export function wipeLabel(info: WipeInfo, now = Date.now()): string {
  if (info.kind === 'never') return t('No wipes');
  if (info.kind === 'fresh') return info.today ? t('Wiped today') : t('Fresh wipe');
  const days = daysSince(info.at, now);
  if (days === 0) return t('Wiped today');
  if (days === 1) return t('Wiped yesterday');
  if (days < 30) return t('Wiped {n} days ago', { n: days });
  const months = Math.round(days / 30);
  return months <= 1 ? t('Wiped a month ago') : t('Wiped {n} months ago', { n: months });
}

/** Wiped within the last week, or the name says "fresh wipe". */
export function isFreshWipe(info: WipeInfo | null, now = Date.now()): boolean {
  if (!info || info.kind === 'never') return false;
  return info.kind === 'fresh' || daysSince(info.at, now) <= 7;
}

/** "4h restarts", "restart every 3 hours" → 4 / 3; null when the name does not say. */
export function parseRestartHours(name: string): number | null {
  const n = name.toLowerCase();
  const m = n.match(/(\d{1,2})\s*(?:h|hrs?|hours?)\s*restarts?|restarts?\s*(?:every\s*)?(\d{1,2})\s*(?:h|hrs?|hours?)\b/);
  const hours = m ? Number(m[1] ?? m[2]) : NaN;
  return hours >= 1 && hours <= 24 ? hours : null;
}

/** "2026-11-29" from a server list (gamehub DB) → a wipe at local midnight of that day; null for anything else or a date after tomorrow. */
export function listedWipe(date: string | null | undefined): WipeInfo | null {
  const m = date?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  return Number.isFinite(at) && at <= Date.now() + 86_400_000 ? { kind: 'date', at } : null;
}
