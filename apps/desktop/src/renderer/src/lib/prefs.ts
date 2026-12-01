/**
 * Small interface preferences kept in this browser profile (not in settings.json), so they need
 * no change in the app's background part. Reading never throws; a missing value is the default.
 */
const SCAN_LAN_KEY = 'gamehub.scanHomeNetwork';

/** "Scan home network" (Settings → Servers): My servers also lists DayZ servers on other PCs at home. */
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
