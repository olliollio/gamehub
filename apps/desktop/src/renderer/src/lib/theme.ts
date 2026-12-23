/**
 * Theming has two independent parts (Olli, 2026-12-02):
 * - the accent colour (lib/accent.ts): one for the whole app, and the player can give any game its own;
 * - the mode, dark or light (base surfaces and text), set as `data-mode` on <html>.
 * Every accent has a dark and a light variant (styles.css). "System" follows Windows and
 * switches live when Windows does (e.g. dark in the evening).
 * The choice is a per-PC look preference, kept in localStorage like the other small preferences.
 */
import { showAccentOf } from './accent';

export type ThemeMode = 'dark' | 'light' | 'system';

const MODE_KEY = 'gamehub.themeMode';
const CHOSEN_KEY = 'gamehub.themeChosen';
const LIGHT_QUERY = '(prefers-color-scheme: light)';

export function getThemeMode(): ThemeMode {
  try {
    const v = localStorage.getItem(MODE_KEY);
    return v === 'light' || v === 'system' ? v : 'dark';
  } catch {
    return 'dark';
  }
}

/** Saves the choice and shows it at once. */
export function setThemeMode(mode: ThemeMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
    localStorage.setItem(CHOSEN_KEY, '1');
  } catch {
    // Not stored: the look still changes until GameHub restarts.
  }
  applyMode();
}

/** False until the player picked a look once (first start asks). */
export function themeChosen(): boolean {
  try {
    return localStorage.getItem(CHOSEN_KEY) === '1';
  } catch {
    return true; // No storage: never nag.
  }
}

/** Dark or light, after resolving "system". */
export function resolvedMode(mode: ThemeMode = getThemeMode()): 'dark' | 'light' {
  if (mode !== 'system') return mode;
  return window.matchMedia?.(LIGHT_QUERY).matches ? 'light' : 'dark';
}

function applyMode(): void {
  document.documentElement.dataset.mode = resolvedMode();
  // Native parts (scrollbars, date pickers) follow the mode too.
  document.documentElement.style.colorScheme = resolvedMode();
}

/** Colours of one game (null: no game picked yet); `general` shows those of the whole app instead (Settings → General). */
export function setGameTheme(game: string | null, general = false): void {
  showAccentOf(game, general);
}

/** Call once before the first render, so the app never flashes in the wrong mode. */
export function initTheme(): void {
  applyMode();
  showAccentOf(null);
  window.matchMedia?.(LIGHT_QUERY).addEventListener('change', () => {
    if (getThemeMode() === 'system') applyMode();
  });
}
