import { useSyncExternalStore } from 'react';

/**
 * Which sections of the server details are folded in. Kept in this browser profile and shared by
 * the pages of all games, which stay mounted: folding one in on a Rust server also folds it in on
 * the 7 Days to Die server still open there.
 */
const KEY = 'gamehub.folds';

/** Sections, and whether they are open until the player folds them. */
const DEFAULTS = { players: true, info: true, mods: true, pzMods: false };
export type FoldId = keyof typeof DEFAULTS;

const listeners = new Set<() => void>();
let folds: Partial<Record<FoldId, boolean>> | null = null;

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(folds));
  } catch {
    // Not stored: the choice holds until GameHub restarts.
  }
}

function load(): Partial<Record<FoldId, boolean>> {
  if (folds) return folds;
  folds = {};
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (stored && typeof stored === 'object') folds = stored;
    // The player chart kept this next to its time range at first.
    else if (localStorage.getItem('gamehub.playerChart')?.endsWith(',closed')) {
      folds = { players: false };
      save();
    }
  } catch {
    // Unreadable: the defaults.
  }
  return folds;
}

export function isOpen(id: FoldId): boolean {
  const open = load()[id];
  return typeof open === 'boolean' ? open : DEFAULTS[id];
}

export function setOpen(id: FoldId, open: boolean): void {
  folds = { ...load(), [id]: open };
  save();
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useFold(id: FoldId): boolean {
  return useSyncExternalStore(subscribe, () => isOpen(id));
}
