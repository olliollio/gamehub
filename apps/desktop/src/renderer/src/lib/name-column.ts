import { useSyncExternalStore } from 'react';

/**
 * Width of the Name column in the server lists (Olli, 2026-12-24): the user drags its right edge.
 * One width for all games, kept in this browser profile.
 *
 * By default the name already takes all the room the other columns leave, so a wider one costs
 * columns: they go one after the other from the right (what fits there moves to the row's second
 * line, as in a narrow window), Ping and Players always stay. The width is a minimum: where the
 * name gets more room anyway (details closed, big window), the list looks as without it.
 */
const KEY = 'gamehub.nameWidth';

function stored(): number | null {
  try {
    const v = Number(localStorage.getItem(KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

let width: number | null = stored();
const listeners = new Set<() => void>();

/** Sets the width for all lists; null: as wide as there is room. `keep` stores it (at the end of a drag). */
export function setNameWidth(px: number | null, keep = true): void {
  const next = px === null ? null : Math.round(px);
  if (next !== width) {
    width = next;
    for (const l of listeners) l();
  }
  if (!keep) return;
  try {
    if (next === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(next));
  } catch {
    // Not stored: the width holds until GameHub restarts.
  }
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function useNameWidth(): number | null {
  return useSyncExternalStore(subscribe, () => width);
}

/** Tailwind's container sizes (px) the grid classes use. */
const SIZES: Record<string, number> = { '': 0, '@lg': 512, '@3xl': 768, '@4xl': 896 };
/** From here the Played tab has its own "Last played" column (components/LastPlayed.tsx). */
const PLAYED_FROM = 1024;
const PLAYED_PX = 152;
/** Beside the columns: padding of the rows (2 × 16), scrollbar (6), frame (2). */
const AROUND = 40;

/** One look of the list, from a certain width on. */
interface Level {
  from: number;
  /** Narrowest width of each column; the name (always the second) is 0. */
  columns: number[];
  gap: number;
  /** The name shares spare room 4 : 1 with the Map column (DayZ). */
  shared: number | null;
}

/** Reads the looks from the list's grid classes, so the numbers stand in one place. */
export function gridLevels(grid: string): Level[] {
  const gaps = [...grid.matchAll(/(?:(@\w+):)?gap-(\d+)/g)].map((m) => ({ from: SIZES[m[1] ?? '']!, px: Number(m[2]) * 4 }));
  return [...grid.matchAll(/(?:(@\w+):)?grid-cols-\[([^\]]+)\]/g)].map((m) => {
    const from = SIZES[m[1] ?? '']!;
    const tokens = m[2]!.split('_').filter((c) => !c.startsWith('var('));
    const shared = tokens.findIndex((c, i) => i !== 1 && c.endsWith('fr)'));
    return {
      from,
      columns: tokens.map((c) => Number(/(\d+)px/.exec(c)?.[1] ?? 0)),
      gap: gaps.filter((g) => g.from <= from).at(-1)?.px ?? 0,
      shared: shared < 0 ? null : shared,
    };
  });
}

export interface NameLayout {
  /** Width the name has without the user's. */
  auto: number;
  /** Widest the name can get. */
  max: number;
  /** Set when the user's width is in effect. */
  sized: {
    name: number;
    /** Width the list's container queries see, so they show the look that leaves the name its room. */
    container: number;
    /** Columns before Ping that are dropped on top of that look. */
    drop: number;
    /** grid-template-columns; the other columns share what the name leaves. */
    template: string;
  } | null;
}

/** How a list of `list` px shows a name column of (at least) `wanted` px. */
export function nameLayout(levels: Level[], list: number, wanted: number | null, played = false): NameLayout {
  type Step = { container: number; columns: number[]; gap: number; drop: number; shared: number | null };
  const steps: Step[] = [];
  levels.forEach((l, i) => {
    if (l.from > list) return;
    const end = Math.min(list, (levels[i + 1]?.from ?? Infinity) - 1);
    if (played && end >= PLAYED_FROM) steps.unshift({ ...l, container: end, columns: [...l.columns.slice(0, 2), PLAYED_PX, ...l.columns.slice(2)], drop: 0, shared: l.shared === null ? null : l.shared + 1 });
    const here: Step[] = [{ ...l, container: played ? Math.min(end, PLAYED_FROM - 1) : end, drop: 0 }];
    // The next narrower look may lack several columns: drop them one by one before going there.
    const missing = l.columns.length - (levels[i - 1]?.columns.length ?? l.columns.length);
    for (let drop = 1; drop < missing; drop++) here.push({ ...here[0]!, drop, columns: [...l.columns.slice(0, -3 - drop), ...l.columns.slice(-3)] });
    steps.splice(played && end >= PLAYED_FROM ? 1 : 0, 0, ...here);
  });
  const room = (s: Step) => list - AROUND - s.gap * (s.columns.length - 1) - s.columns.reduce((a, b) => a + b, 0);
  const widest = steps[0]!;
  const spare = room(widest);
  const map = widest.shared === null ? null : widest.columns[widest.shared]!;
  const auto = Math.round(map === null ? spare : Math.min(spare, ((spare + map) * 4) / 5));
  const max = Math.max(auto, Math.round(Math.max(...steps.map(room))));
  if (wanted === null || wanted <= auto || max <= auto) return { auto, max, sized: null };
  const name = Math.min(wanted, max);
  const step = steps.find((s) => Math.round(room(s)) >= name)!;
  const last = step.columns.length - 1;
  const template = step.columns.map((px, i) => (i === 1 ? `${name}px` : i === 0 || i === last ? `${px}px` : `minmax(${px}px, ${px}fr)`)).join(' ');
  return { auto, max, sized: { name, container: step.container, drop: step.drop, template } };
}
