import { useSyncExternalStore } from 'react';
import type { BrowseServer, GameId } from '../../../shared/ipc';

/**
 * "Tell me when a slot is free" (Olli, 2026-12-23): full servers GameHub keeps asking until someone
 * leaves. Holds until GameHub closes; the asking and the Windows notice are in components/SlotAlerts.tsx.
 */
export interface SlotWatch {
  game: GameId;
  /** `host:port`, as the server list writes it. */
  address: string;
  queryPort: number;
  name: string;
}

let watches: SlotWatch[] = [];
const listeners = new Set<() => void>();

function update(next: SlotWatch[]): void {
  watches = next;
  listeners.forEach((l) => l());
}

export function watchSlot(watch: SlotWatch): void {
  if (!isWatched(watch.address)) update([...watches, watch]);
}

/** Found a slot, joined, or no longer wanted. */
export function unwatchSlot(address: string): void {
  if (isWatched(address)) update(watches.filter((w) => w.address !== address));
}

export function toggleSlotWatch(watch: SlotWatch): void {
  if (isWatched(watch.address)) unwatchSlot(watch.address);
  else watchSlot(watch);
}

export function getSlotWatches(): SlotWatch[] {
  return watches;
}

export function isWatched(address: string): boolean {
  return watches.some((w) => w.address === address);
}

/** Nobody can join right now: every slot is taken, or players already wait for the next one. */
export function isFull(s: Pick<BrowseServer, 'players' | 'maxPlayers' | 'queue'>): boolean {
  return s.maxPlayers > 0 && (s.players >= s.maxPlayers || (s.queue ?? 0) > 0);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSlotWatches(): SlotWatch[] {
  return useSyncExternalStore(subscribe, getSlotWatches);
}

export function useIsWatched(address: string): boolean {
  return useSyncExternalStore(subscribe, () => isWatched(address));
}
