import { isGameId } from '@gamehub/games';
import type { GameId } from '../../../shared/ipc';
import { PLAYER_RANGES, type PlayerRange } from './player-history';

/**
 * Small interface preferences kept in this browser profile (not in settings.json), so they need
 * no change in the app's background part. Reading never throws; a missing value is the default.
 */
const SCAN_LAN_KEY = 'gamehub.scanHomeNetwork';

/** "Scan home network" (Settings → Servers): Browse → Direct connect also lists DayZ servers on other PCs at home. */
export function getScanLan(): boolean {
  try {
    return localStorage.getItem(SCAN_LAN_KEY) === '1';
  } catch {
    return false;
  }
}

export function setScanLan(on: boolean): void {
  try {
    if (on) localStorage.setItem(SCAN_LAN_KEY, '1');
    else localStorage.removeItem(SCAN_LAN_KEY);
  } catch {
    // Not stored: the switch still works until GameHub restarts.
  }
}

const PIN_FILTERS_KEY = 'gamehub.pinFilters';

/** "Always show filters" (Settings) / "Pin filters" (Browse): the filters sit under the search instead of in its panel. */
export function getPinFilters(): boolean {
  try {
    return localStorage.getItem(PIN_FILTERS_KEY) === '1';
  } catch {
    return false;
  }
}

export function setPinFilters(on: boolean): void {
  try {
    if (on) localStorage.setItem(PIN_FILTERS_KEY, '1');
    else localStorage.removeItem(PIN_FILTERS_KEY);
  } catch {
    // Not stored: the choice holds until GameHub restarts.
  }
}

const SHOW_SUSPECT_KEY = 'gamehub.showSuspicious';

/** Browse: list servers that look fake (bots, copied names, test servers) too. Off by default. */
export function getShowSuspect(): boolean {
  try {
    return localStorage.getItem(SHOW_SUSPECT_KEY) === '1';
  } catch {
    return false;
  }
}

export function setShowSuspect(on: boolean): void {
  try {
    if (on) localStorage.setItem(SHOW_SUSPECT_KEY, '1');
    else localStorage.removeItem(SHOW_SUSPECT_KEY);
  } catch {
    // Not stored: the choice holds until GameHub restarts.
  }
}

const START_GAME_KEY = 'gamehub.startGame';

/**
 * Game GameHub opens with (Olli, 2026-12-18): set by "Remember my choice" on the start screen or in
 * Settings (Game at start). null: the start screen asks every time.
 */
export function getStartGame(): GameId | null {
  try {
    const v = localStorage.getItem(START_GAME_KEY);
    return isGameId(v) ? v : null;
  } catch {
    return null;
  }
}

export function setStartGame(game: GameId | null): void {
  try {
    if (game) localStorage.setItem(START_GAME_KEY, game);
    else localStorage.removeItem(START_GAME_KEY);
  } catch {
    // Not stored: the start screen asks again next time.
  }
}

const WORLDS_KEEP_DAYS_KEY = 'gamehub.sevenDaysKeepDays';
/** Choices for "Clean up" on 7 Days to Die → Worlds (Settings → 7 Days to Die). */
export const WORLDS_KEEP_DAY_CHOICES = [3, 7, 14, 30] as const;

/** 7 Days to Die → Worlds → Clean up keeps worlds used within this many days (default 7). */
export function getWorldsKeepDays(): number {
  try {
    const v = Number(localStorage.getItem(WORLDS_KEEP_DAYS_KEY));
    return (WORLDS_KEEP_DAY_CHOICES as readonly number[]).includes(v) ? v : 7;
  } catch {
    return 7;
  }
}

export function setWorldsKeepDays(days: number): void {
  try {
    localStorage.setItem(WORLDS_KEEP_DAYS_KEY, String(days));
  } catch {
    // Not stored: Clean up keeps 7 days after a restart.
  }
}

const PLAYER_CHART_KEY = 'gamehub.playerChart';

/** Player chart in the server details: the time range chosen last, and whether it is folded in. */
export interface PlayerChartPrefs {
  range: PlayerRange;
  open: boolean;
}

export function getPlayerChart(): PlayerChartPrefs {
  try {
    const [range, state] = (localStorage.getItem(PLAYER_CHART_KEY) ?? '').split(',');
    return { range: PLAYER_RANGES.find((r) => r === range) ?? '24h', open: state !== 'closed' };
  } catch {
    return { range: '24h', open: true };
  }
}

export function setPlayerChart({ range, open }: PlayerChartPrefs): void {
  try {
    localStorage.setItem(PLAYER_CHART_KEY, `${range},${open ? 'open' : 'closed'}`);
  } catch {
    // Not stored: the next server starts with the default again.
  }
}
