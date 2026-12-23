import { isGameId } from '@gamehub/games';
import type { GameId } from '../../../shared/ipc';

/**
 * Accent colour the player picks (Olli, 2026-12-23): one for the whole app, and any game can have its own.
 * Only the hue is free. Lightness is fixed per mode in styles.css, so text stays readable with every choice,
 * and each hue gets the strongest colour a normal screen can still show. styles.css builds everything else
 * from the four variables set here.
 */
export type Accent = number | 'gray';

export const DEFAULT_ACCENT = 115.7; // GameHub green

const KEY = 'gamehub.accent';
const TINT_KEY = 'gamehub.tintSurfaces';
const keyOf = (game: GameId | null) => (game ? `${KEY}.${game}` : KEY);

/** Lightness of the accent in dark and light mode; styles.css uses the same numbers (test/accent.test.ts). */
export const ACCENT_LIGHTNESS = { dark: 0.787, light: 0.537 } as const;
const STRONGEST = 0.132;

export function parseAccent(stored: string | null): Accent | null {
  if (stored === 'gray') return 'gray';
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

let shown: GameId | null = null;

/** Shows the colours of this game; null = the colour of the whole app. */
export function showAccentOf(game: string | null): void {
  shown = isGameId(game) ? game : null;
  apply();
}

/** Variables for one accent, also used by the colour fields in Settings. */
export function accentVars(accent: Accent): Record<string, string> {
  const hue = accent === 'gray' ? 0 : accent;
  const chroma = (mode: 'dark' | 'light') => (accent === 'gray' ? '0' : strongestChroma(ACCENT_LIGHTNESS[mode], hue).toFixed(4));
  return { '--accent-hue': String(hue), '--accent-chroma-dark': chroma('dark'), '--accent-chroma-light': chroma('light') };
}

function apply(): void {
  const accent = (shown && getGameAccent(shown)) ?? getAccent();
  const root = document.documentElement;
  for (const [name, value] of Object.entries(accentVars(accent))) root.style.setProperty(name, value);
  root.style.setProperty('--tint', getTintSurfaces() && accent !== 'gray' ? '1' : '0');
  // The background picture is green by itself; it is only recoloured for another accent.
  root.toggleAttribute('data-recolor', accent !== DEFAULT_ACCENT);
}

/** Highest chroma of an oklch colour, up to STRONGEST, that every screen (sRGB) can show. */
export function strongestChroma(lightness: number, hue: number): number {
  if (fitsSrgb(lightness, STRONGEST, hue)) return STRONGEST;
  let low = 0;
  let high = STRONGEST;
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
