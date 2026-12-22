import { useSyncExternalStore } from 'react';
import type { GameId } from '../../../shared/ipc';
import { api } from './api';
import { msg, t } from './i18n';
import { endServerDownload, getServerDownload, setServerJoin, showServer } from './server-downloads';

/**
 * The game start the launch screen (components/LaunchScreen.tsx) shows. Lives outside the details
 * columns, so the screen stays when the player looks at another server, page or game meanwhile.
 *
 * Before it, while "Download & join" fetches mods, the screen follows the waiting join in
 * lib/server-downloads.ts; both are one screen ("Preparing launch", then "Game is starting").
 */
export type LaunchPhase =
  /** GameHub is about to start the game: last checks of the server. */
  | 'joining'
  /** The game was started; its process or window is not there yet. */
  | 'starting'
  /** Longer than usual without a window. */
  | 'slow'
  /** The game's window is open. */
  | 'running'
  /** The game ended before its window opened. */
  | 'exited';

export interface Launch {
  game: GameId;
  address: string;
  name: string;
  phase: LaunchPhase;
  /** When this phase group began: the bar on the screen goes by it. */
  startedAt: number;
  /** What the player has to do in the game (SCUM, ARK: paste the address or command). */
  hint?: string;
}

/** 'joining' normally lasts a second or two; a join that got stuck must not leave the screen up. */
const JOINING_MAX_MS = 25_000;

interface State {
  launch: Launch | null;
  /** Server whose "Preparing launch" the player shrank into the top bar with "Keep browsing". */
  minimised: string | null;
}

let state: State = { launch: null, minimised: null };
/** Server whose screen already came back by itself: shrunk again after that, it stays small until the game starts. */
let returned: string | null = null;
let joiningTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function update(next: Partial<State>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

/** Shows "Game is starting" for this server. */
export function startLaunch(launch: Omit<Launch, 'startedAt'>): void {
  clearTimeout(joiningTimer);
  if (launch.phase === 'joining') joiningTimer = setTimeout(endJoining, JOINING_MAX_MS);
  // From 'joining' to 'starting' the bar goes on instead of starting again.
  const startedAt = state.launch?.address === launch.address && state.launch.phase === 'joining' ? state.launch.startedAt : Date.now();
  // Another server's shrunk screen stays shrunk.
  update({ launch: { ...launch, startedAt }, minimised: state.minimised === launch.address ? null : state.minimised });
}

export function setLaunchPhase(phase: LaunchPhase): void {
  if (state.launch && state.launch.phase !== phase) update({ launch: { ...state.launch, phase } });
}

export function endLaunch(): void {
  clearTimeout(joiningTimer);
  if (state.launch) update({ launch: null });
}

/** The join did not get to the start of the game (a question or an error shows in the details): the screen goes away. */
export function endJoining(): void {
  if (state.launch?.phase === 'joining') endLaunch();
}

export function minimiseLaunch(address: string | null): void {
  if (state.minimised !== address) update({ minimised: address });
}

/** The downloads are nearly done: the shrunk screen comes back by itself, once. */
export function returnLaunch(address: string): void {
  if (returned === address || state.minimised !== address) return;
  returned = address;
  minimiseLaunch(null);
}

/** A new join waits for its downloads: its screen shows in full. */
export function showPreparing(): void {
  returned = null;
  minimiseLaunch(null);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLaunchState(): State {
  return state;
}

export function useLaunchState(): State {
  return useSyncExternalStore(subscribe, getLaunchState);
}

/** Something the launch screen did that the server's details column tells the player about. */
export type LaunchNotice =
  /** Its downloads were stopped. `ids`: all of them, finished ones included; `added`: mods the player did not have before (undo). */
  | { kind: 'cancelled'; ids: string[]; added: string[]; wasJoin: boolean }
  /** Mods failed to download, so the waiting join did not start. */
  | { kind: 'failed'; ids: string[] }
  | { kind: 'message'; tone: 'warn' | 'bad'; text: string };

/** Window event (detail: the server's address): a notice waits for this server's details column. */
const NOTICE_EVENT = 'gamehub:launch-notice';
const notices = new Map<string, LaunchNotice>();

export function postNotice(address: string, notice: LaunchNotice): void {
  notices.set(address, notice);
  window.dispatchEvent(new CustomEvent(NOTICE_EVENT, { detail: address }));
}

/** Hands this server's notices to `show`: a waiting one now, later ones as they come. Returns the clean-up. */
export function onNotice(address: string, show: (notice: LaunchNotice) => void): () => void {
  const take = () => {
    const notice = notices.get(address);
    if (!notice) return;
    notices.delete(address);
    show(notice);
  };
  const listener = (e: Event) => (e as CustomEvent<string>).detail === address && take();
  take();
  window.addEventListener(NOTICE_EVENT, listener);
  return () => window.removeEventListener(NOTICE_EVENT, listener);
}

/**
 * Stops this server's downloads and the join that waits for them. Nothing is uninstalled; mods that
 * finished stay, so the next join is quicker.
 */
export async function cancelServerDownload(address: string, ids: string[] = getServerDownload(address)?.ids ?? []): Promise<void> {
  const wasJoin = getServerDownload(address)?.join ?? false;
  setServerJoin(address, false);
  await api.cancelDownloads(ids).catch(() => undefined);
  const added = await api.getNewSubscriptions(ids).catch(() => [] as string[]);
  // Mods that finished stay: "Remove this server's mods" can take them away later.
  void api.rememberServerDownloads(address, ids).catch(() => undefined);
  endServerDownload(address);
  postNotice(address, { kind: 'cancelled', ids, added, wasJoin });
}

/** Cancel on "Preparing launch": as above, then back to that server, where the notice offers the undo. */
export async function cancelPreparing(address: string): Promise<void> {
  await cancelServerDownload(address);
  showServer(address);
}

/** A cancelled game may still come up when Steam was already busy starting it: watched for this long. */
const LATE_START_MS = 20_000;

/** Cancel on "Game is starting": ends the game that is loading. Mods are not touched. */
export async function cancelStart(): Promise<void> {
  const { launch } = state;
  if (!launch) return;
  // Nothing was started yet: the join sees that the screen is gone and stops.
  if (launch.phase === 'joining') return endLaunch();
  const { game, address } = launch;
  const result = await api.cancelGameStart(game);
  if (state.launch?.address === address) endLaunch();
  const done = game === 'dayz' ? msg('Start cancelled. Your mods stay installed, so you can join again any time.') : msg('Start cancelled.');
  postNotice(address, result.ok ? { kind: 'message', tone: 'warn', text: t(done) } : { kind: 'message', tone: 'bad', text: t(result.error) });
  if (result.ok && !result.value.closed) void closeLateStart(game);
}

async function closeLateStart(game: GameId): Promise<void> {
  const until = Date.now() + LATE_START_MS;
  while (Date.now() < until) {
    await new Promise((done) => setTimeout(done, 2000));
    if (state.launch) return; // The player joined again meanwhile.
    const status = await api.getGameStatus(game).catch(() => null);
    if (status?.running) {
      await api.cancelGameStart(game).catch(() => undefined);
      return;
    }
  }
}

/** How long this game took to open its window last time on this PC: the bar on the screen follows it. */
const durationKey = (game: GameId) => `gamehub.launchMs.${game}`;
/** First start: DayZ often needs over a minute, the others less. */
const FIRST_GUESS_MS = { dayz: 80_000, other: 45_000 };

export function usualLaunchMs(game: GameId): number {
  try {
    const ms = Number(localStorage.getItem(durationKey(game)));
    if (ms >= 3_000 && ms <= 600_000) return ms;
  } catch {
    // No storage: the first guess.
  }
  return game === 'dayz' ? FIRST_GUESS_MS.dayz : FIRST_GUESS_MS.other;
}

export function rememberLaunchMs(game: GameId, ms: number): void {
  try {
    localStorage.setItem(durationKey(game), String(Math.round(ms)));
  } catch {
    // Not stored: only the bar's guess stays rough.
  }
}

/** Share of the bar after `ms` when the start usually takes `usual`: steady to 90 %, then ever slower, never full. */
export function launchShare(ms: number, usual: number): number {
  const x = Math.max(0, ms) / usual;
  return x <= 1 ? 0.9 * x : 0.9 + 0.08 * (1 - Math.exp(-(x - 1) * 1.5));
}
