import { useSyncExternalStore } from 'react';
import { matchBackendTemplate } from './backend-texts';
import { t } from './i18n';

/**
 * Streamer mode (Olli, 2026-12-28): hides everything that tells viewers which server the player is on
 * (server names, addresses, notes, descriptions, a server's mod names, the Rust map) and the names of
 * Steam friends, on screen and in Windows notices. What gets copied to the clipboard stays real.
 *
 * The switch is a setting of the backend (`streamerMode`, which also takes the server out of the
 * Discord status); App hands each change on to here. A component that shows a server or a friend asks
 * useStreamerMode() and prints name(…) / address(…), also in tooltips; code outside React uses
 * streamerView(). Everything is a fixed text, never a blur: a blur keeps the length and can be undone.
 */
export interface StreamerView {
  on: boolean;
  /** A server's name as it may be shown. */
  name: (real: string) => string;
  /** `host:port` as it may be shown. */
  address: (real: string) => string;
  /** A map's name, null when it must not be shown: Rust, 7 Days to Die and Project Zomboid owners type
   *  their own, often with the server's name in it. DayZ, SCUM and ARK report the game's own names. */
  map: (real: string) => string | null;
  /** Steam friends in one text: their names, else only how many. */
  friends: (names: string[]) => string;
  /** An error text for the screen (translated): some carry the address that was typed. */
  error: (text: string) => string;
}

export const HIDDEN_ADDRESS = '•••.•••.•••.•••';
/** For text fields: what the player types (a server's name, an address) shows as dots. */
export const DOTS = '[-webkit-text-security:disc]';

/** Maps that come with Rust, 7 Days to Die and Project Zomboid: they say nothing about the server. */
const GAME_MAPS = /^(procedural map|barren|hapisisland|savasisland(_koth)?|craggyisland|navezgane|pregen\d+k?\d*|(muldraugh|riverside|rosewood|west point), ky)$/i;

const same = (text: string) => text;

const OFF: StreamerView = { on: false, name: same, address: same, map: same, friends: (names) => names.join(', '), error: (text) => t(text) };

const ON: StreamerView = {
  on: true,
  name: () => t('Hidden server'),
  address: () => HIDDEN_ADDRESS,
  map: (real) => (GAME_MAPS.test(real.trim()) ? real : null),
  friends: (names) => t('{n} friends', { n: names.length }),
  error: (text) => {
    const found = matchBackendTemplate(text);
    if (!found) return t(text);
    const params = Object.fromEntries(Object.entries(found.params).map(([k, v]) => [k, k === 'address' || k === 'host' ? HIDDEN_ADDRESS : v]));
    return t(found.template, params);
  },
};

let view = OFF;
const listeners = new Set<() => void>();

export function setStreamerMode(on: boolean): void {
  const next = on ? ON : OFF;
  if (next === view) return;
  view = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function streamerView(): StreamerView {
  return view;
}

export function useStreamerMode(): StreamerView {
  return useSyncExternalStore(subscribe, streamerView);
}
