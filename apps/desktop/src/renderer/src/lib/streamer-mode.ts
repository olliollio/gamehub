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
 * useStreamerMode() and puts name(…) / address(…) into tooltips and sentences; code outside React uses
 * streamerView(). On the page itself, <ServerName> and <ServerAddress> (components/StreamerMode.tsx) show
 * a blur (Olli, 2026-12-28), which lies over made-up text: a blur over the real one can be undone.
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

const LETTERS = 'aeinorstlumdkgbp';
/** New at every start and never stored, so what lies under the blur tells nothing about the name. */
const salt = crypto.getRandomValues(new Uint32Array(1))[0]!;

/** Made-up text to lie under the blur in place of a server's name: the same one for a server until GameHub closes, so list and details match. */
export function standIn(real: string): string {
  let h = salt;
  const next = (n: number) => {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
    return ((h ^ (h >>> 13)) >>> 0) % n;
  };
  for (const c of real) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193);
  const words = Array.from({ length: 3 + next(3) }, () => Array.from({ length: 3 + next(6) }, () => LETTERS[next(LETTERS.length)]).join(''));
  return words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
}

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
