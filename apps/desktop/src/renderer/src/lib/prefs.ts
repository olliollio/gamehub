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
