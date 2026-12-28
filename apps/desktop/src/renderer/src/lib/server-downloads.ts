import type { GameId } from '../../../shared/ipc';
import { useSyncExternalStore } from 'react';

/**
 * Servers whose mods GameHub is downloading, started in a server's details column ("Download mods" or
 * "Download & join"). Lives outside the details column, so its progress, its Cancel button and a
 * waiting join are still there after the player looked at other servers (Olli, 2026-12-16), and the
 * download manager can say which server a mod is for.
 */
export interface ServerDownload {
  /** `host:port`, as the server list writes it. */
  address: string;
  name: string;
  /** Workshop ids queued for this server, finished ones included. */
  ids: string[];
  /** "Download & join": GameHub joins once these downloads are done. */
  join: boolean;
}

/** Opens the server in `detail` (its address) in Browse's details column: shared links land here. */
export const OPEN_SERVER_EVENT = 'gamehub:open-server';
/** Shows Browse (DayZ, Browse page), e.g. when a join that waited for its downloads starts. */
export const SHOW_BROWSE_EVENT = 'gamehub:show-browse';

/** Server waiting to be opened in Browse: a game's Browse mounts only once that game is picked, maybe after the request. */
let pendingOpen: { game: GameId; address: string; join: boolean; link: boolean; queryPort?: number } | null = null;

/**
 * Opens this server in the Browse of `game` (DayZ when left out): now if it is there, else as soon as it mounts.
 * `join`: and joins it, like the Join button. `link`: it comes from outside the app (a link, a notice), so the
 * list shows it at the top (useLinkedServer.ts). `queryPort`: when it is known (a saved server).
 */
export function requestOpenServer(address: string, game: GameId = 'dayz', join = false, link = false, queryPort?: number): void {
  pendingOpen = { game, address, join, link, queryPort };
  window.dispatchEvent(new CustomEvent(OPEN_SERVER_EVENT, { detail: address }));
}

/** The server waiting to be opened in `game`'s Browse, once (Browse takes it on mount and on each request). */
export function takePendingOpen(game: GameId = 'dayz'): { address: string; join: boolean; link: boolean; queryPort?: number } | null {
  if (pendingOpen?.game !== game) return null;
  const { address, join, link, queryPort } = pendingOpen;
  pendingOpen = null;
  return { address, join, link, queryPort };
}

/** Shows this server in Browse, from anywhere in the app (e.g. the download manager). */
export function showServer(address: string): void {
  window.dispatchEvent(new Event(SHOW_BROWSE_EVENT));
  requestOpenServer(address);
}

let downloads: ServerDownload[] = [];
const listeners = new Set<() => void>();

function update(next: ServerDownload[]) {
  downloads = next;
  for (const listener of listeners) listener();
}

/** Mods were queued for this server: adds them to its running download, or starts one. */
export function addServerDownload(address: string, name: string, ids: string[]): void {
  const current = downloads.find((d) => d.address === address);
  update(
    current
      ? downloads.map((d) => (d === current ? { ...d, name, ids: [...new Set([...d.ids, ...ids])] } : d))
      : [...downloads, { address, name, ids: [...new Set(ids)], join: false }],
  );
}

/**
 * A join waits for this server's downloads (true), or no longer does (false). Only one join can wait:
 * a new one takes the place of an earlier one, whose mods still finish downloading.
 */
export function setServerJoin(address: string, join: boolean): void {
  if (!downloads.some((d) => d.address === address && d.join !== join)) return;
  update(downloads.map((d) => (d.address === address ? { ...d, join } : join && d.join ? { ...d, join: false } : d)));
}

/** The server's downloads are done or cancelled. */
export function endServerDownload(address: string): void {
  if (!downloads.some((d) => d.address === address)) return;
  update(downloads.filter((d) => d.address !== address));
}

export function getServerDownloads(): ServerDownload[] {
  return downloads;
}

export function getServerDownload(address: string): ServerDownload | undefined {
  return downloads.find((d) => d.address === address);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Running server downloads, oldest first; re-renders when one starts, changes or ends. */
export function useServerDownloads(): ServerDownload[] {
  return useSyncExternalStore(subscribe, getServerDownloads);
}
