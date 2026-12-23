import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type { GameId } from '../../../shared/ipc';

/**
 * Browse filters, kept per game across restarts (Olli, 2026-12-23) in this browser profile. Only what
 * differs from the default is stored, so a default changed later reaches everyone who never touched it.
 */
const KEY = 'gamehub.filters';

/** Ping limit until the player picks another: far servers hardly anyone joins (Olli, 2026-12-07). */
export const DEFAULT_MAX_PING = 150;

type Stored = Partial<Record<GameId, Record<string, unknown>>>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function load(): Stored {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return isObject(stored) ? stored : {};
  } catch {
    return {}; // Unreadable: the defaults.
  }
}

/** The stored value where it still has the shape of `initial`, else `initial`; objects field by field. */
export function readFilter<T>(game: GameId, name: string, initial: T): T {
  const all = load()[game];
  return isObject(all) ? merged(all[name], initial) : initial;
}

function merged<T>(stored: unknown, initial: T): T {
  if (Array.isArray(initial)) return (Array.isArray(stored) && stored.every((v) => typeof v === 'string') ? stored : initial) as T;
  if (isObject(initial)) {
    if (!isObject(stored)) return initial;
    return Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, merged(stored[k], v)])) as T;
  }
  return typeof stored === typeof initial ? (stored as T) : initial;
}

export function writeFilter<T>(game: GameId, name: string, value: T, initial: T): void {
  const all = load();
  const { [name]: _before, ...rest } = isObject(all[game]) ? all[game] : {};
  const changed = JSON.stringify(value) !== JSON.stringify(initial);
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...all, [game]: changed ? { ...rest, [name]: value } : rest }));
  } catch {
    // Not stored: the filter holds until GameHub restarts.
  }
}

/** useState for one filter of a game that is still set after a restart. */
export function useSavedFilter<T>(game: GameId, name: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState(() => readFilter(game, name, initial));
  useEffect(() => writeFilter(game, name, value, initial), [value]); // eslint-disable-line react-hooks/exhaustive-deps -- game, name and default never change
  return [value, setValue];
}
