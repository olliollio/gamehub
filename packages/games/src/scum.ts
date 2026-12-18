/**
 * SCUM servers are not in Steam's server list: the game keeps its own master server. GameHub gets
 * the list from LauncherDB (gamehubdb.io), the GameHub service as the fallback (see
 * apps/desktop/src-tauri/src/scum.rs), and this is what it knows about each server besides name,
 * players and version. LauncherDB names the play style "pve" / "pvp" / "pvp-pve" (from the server
 * name, so only for about a quarter of the servers).
 *
 * Read from the SCUM master list (Dec 2026, ~4,900 servers): the play style is a small number,
 * 0 = PvE (the server default), 1 = PvP, 2 = PvPvE; other values are rare and left unnamed.
 */
export type ScumPlaystyle = 'pve' | 'pvp' | 'pvpve';

export interface ScumServerInfo {
  playstyle: ScumPlaystyle | null;
  /** Run by the game's makers ("SCUM Server Official …"). */
  official: boolean | null;
  password: boolean | null;
  /** In-game time "HH:MM". */
  gameTime: string | null;
  /** Last wipe "YYYY-MM-DD", where the list knows it. */
  wipeDate?: string | null;
  /** Loot multiplier the server names (3 = "loot x3"). */
  loot?: number | null;
  /** "roleplay", "hardcore", "beginner", "vanilla", "modded". */
  tags?: string[];
}

/** The master list's play style number → name; null for values that have no known meaning. */
export function scumPlaystyle(value: unknown): ScumPlaystyle | null {
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase().replace(/[^a-z]/g, '');
    if (v === 'pvppve') return 'pvpve';
    return v === 'pve' || v === 'pvp' || v === 'pvpve' ? v : null;
  }
  if (value === 0) return 'pve';
  if (value === 1) return 'pvp';
  if (value === 2) return 'pvpve';
  return null;
}

/** "18:09" from hours as a fraction (18.15) or a "H:MM" text; null when it does not look like a time of day. */
export function scumGameTime(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 24) {
    const minutes = Math.floor(value * 60 + 1e-6);
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  if (typeof value === 'string') {
    const m = value.trim().match(/^(\d{1,2}):(\d{2})/);
    if (m && Number(m[1]) < 24 && Number(m[2]) < 60) return `${m[1]!.padStart(2, '0')}:${m[2]}`;
  }
  return null;
}

/** "1.3.6.4.182282" → "1.3.6.4" (the build number only clutters the list); the text itself when it looks different. */
export function scumVersion(version: string): string {
  const v = version.trim();
  const m = v.match(/^(\d+\.\d+\.\d+\.\d+)\.\d+$/);
  return m ? m[1]! : v;
}
