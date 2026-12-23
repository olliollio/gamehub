import { isGameId } from '@gamehub/games';
import type { GameId } from '../../../shared/ipc';
import { OFFICIAL_COLORS } from '../../../shared/theme';

/**
 * Accent colour the player picks (Olli, 2026-12-23): one for the whole app, and any game can have its own.
 * Only the hue is free. Lightness is fixed per mode, so text stays readable with every choice, and each hue
 * gets the strongest colour a normal screen can still show. styles.css builds everything else from the
 * variables set here.
 *
 * 'official' is the brand colour of the game on screen, shown exactly as it is. Most of them are too dark (or,
 * on light surfaces, too bright) for small text, so text and thin lines use a readable shade of the same hue.
 */
export type Accent = number | 'gray' | 'official';

export const DEFAULT_ACCENT = 115.7; // GameHub green

const KEY = 'gamehub.accent';
const TINT_KEY = 'gamehub.tintSurfaces';
const keyOf = (game: GameId | null) => (game ? `${KEY}.${game}` : KEY);

/** Lightness of the accent in dark and light mode. */
const LIGHTNESS = { dark: 0.787, light: 0.537 } as const;
const STRONGEST = 0.132;
/** Text in a brand colour: at least this light on dark surfaces, at most this light on light ones. */
const TEXT_LIGHTNESS = { dark: 0.7, light: 0.537 } as const;
const WHITE = 'oklch(1 0 0)';

export function parseAccent(stored: string | null): Accent | null {
  if (stored === 'gray' || stored === 'official') return stored;
  if (!stored) return null;
  const hue = Number(stored);
  return Number.isFinite(hue) && hue >= 0 && hue <= 360 ? hue : null;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Not stored: the choice is lost at the next start.
  }
}

/** The colour of the whole app. */
export function getAccent(): Accent {
  return parseAccent(read(KEY)) ?? DEFAULT_ACCENT;
}

/** A game's own colour; null = it uses the colour of the whole app. */
export function getGameAccent(game: GameId): Accent | null {
  return parseAccent(read(keyOf(game)));
}

/** Saves the colour of the whole app (game = null) or of one game (accent = null: back to the app's) and shows it. */
export function setAccent(game: GameId | null, accent: Accent | null): void {
  write(keyOf(game), accent === null ? null : String(accent));
  apply();
}

/** Surfaces and text carry a touch of the accent (default, Olli); off: neutral grey. */
export function getTintSurfaces(): boolean {
  return read(TINT_KEY) !== '0';
}

export function setTintSurfaces(on: boolean): void {
  write(TINT_KEY, on ? null : '0');
  apply();
}

let shown: { game: GameId | null; general: boolean } = { game: null, general: false };

/**
 * Shows the colours of this game (null = no game yet). `general`: ignore the game's own colour and show the one
 * of the whole app, for the General tab of Settings.
 */
export function showAccentOf(game: string | null, general = false): void {
  shown = { game: isGameId(game) ? game : null, general };
  apply();
}

/** CSS variables of one accent, also used by the colour fields in Settings. Without a game, 'official' is GameHub green. */
export function accentVars(accent: Accent, game: GameId | null = null): Record<string, string> {
  if (accent === 'official') return game ? brandVars(OFFICIAL_COLORS[game]) : accentVars(DEFAULT_ACCENT);
  const hue = accent === 'gray' ? 0 : accent;
  const chroma = (lightness: number) => (accent === 'gray' ? 0 : strongestChroma(lightness, hue));
  const dark = oklch(LIGHTNESS.dark, chroma(LIGHTNESS.dark), hue);
  const light = oklch(LIGHTNESS.light, chroma(LIGHTNESS.light), hue);
  return {
    '--accent-hue': String(hue),
    '--accent-dark': dark,
    '--accent-text-dark': dark,
    '--accent-ink-dark': darkInk(chroma(LIGHTNESS.dark), hue),
    '--accent-light': light,
    '--accent-text-light': light,
    '--accent-ink-light': WHITE,
  };
}

function brandVars(hex: string): Record<string, string> {
  const { lightness, chroma, hue } = hexToOklch(hex);
  const text = (l: number) => oklch(l, strongestChroma(l, hue, chroma), hue);
  // Lettering on the colour: whichever of white and near-black stands out more.
  const ink = lightness < 0.66 ? WHITE : darkInk(chroma, hue);
  return {
    '--accent-hue': hue.toFixed(1),
    '--accent-dark': hex,
    '--accent-text-dark': text(Math.max(lightness, TEXT_LIGHTNESS.dark)),
    '--accent-ink-dark': ink,
    '--accent-light': hex,
    '--accent-text-light': text(Math.min(lightness, TEXT_LIGHTNESS.light)),
    '--accent-ink-light': ink,
  };
}

const oklch = (lightness: number, chroma: number, hue: number) => `oklch(${lightness.toFixed(3)} ${chroma.toFixed(4)} ${hue.toFixed(1)})`;
const darkInk = (chroma: number, hue: number) => oklch(0.194, chroma / 10, hue);

/** The accent as a hue for the slider: a brand colour's own hue, green for gray. */
export function hueOf(accent: Accent, game: GameId | null): number {
  if (typeof accent === 'number') return accent;
  return accent === 'official' && game ? hexToOklch(OFFICIAL_COLORS[game]).hue : DEFAULT_ACCENT;
}

function apply(): void {
  const { game, general } = shown;
  const accent = (game && !general ? getGameAccent(game) : null) ?? getAccent();
  const root = document.documentElement;
  for (const [name, value] of Object.entries(accentVars(accent, game))) root.style.setProperty(name, value);
  root.style.setProperty('--tint', getTintSurfaces() && accent !== 'gray' ? '1' : '0');
  const hue = accent === 'gray' ? null : hueOf(accent, game);
  root.toggleAttribute('data-warm', hue !== null && (hue >= 355 || hue <= 85));
  // GameHub green: the background picture is green by itself, and light mode has its own shade.
  root.toggleAttribute('data-recolor', !(accent === DEFAULT_ACCENT || (accent === 'official' && !game)));
}

/** Highest chroma of an oklch colour, up to `limit`, that every screen (sRGB) can show. */
export function strongestChroma(lightness: number, hue: number, limit = STRONGEST): number {
  if (fitsSrgb(lightness, limit, hue)) return limit;
  let low = 0;
  let high = limit;
  for (let i = 0; i < 12; i++) {
    const mid = (low + high) / 2;
    if (fitsSrgb(lightness, mid, hue)) low = mid;
    else high = mid;
  }
  return low;
}

function fitsSrgb(lightness: number, chroma: number, hue: number): boolean {
  return toLinearSrgb(lightness, chroma, hue).every((c) => c >= 0 && c <= 1);
}

/** oklch → red, green, blue in linear light, 0–1 (outside of that: no normal screen can show it). */
export function toLinearSrgb(lightness: number, chroma: number, hue: number): number[] {
  const angle = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(angle);
  const b = chroma * Math.sin(angle);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function hexToOklch(hex: string): { lightness: number; chroma: number; hue: number } {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const yellow = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    lightness: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    chroma: Math.hypot(a, yellow),
    hue: ((Math.atan2(yellow, a) * 180) / Math.PI + 360) % 360,
  };
}
