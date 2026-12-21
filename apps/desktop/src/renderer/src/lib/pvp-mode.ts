/**
 * PvE, PvP or both, read from a DayZ server's name: the server list has no setting for it.
 * DayZ is PvP unless a server says otherwise, so a name that says nothing counts as PvP.
 * Both: "PvPvE", "PvE/PvP", "PvE w/ PvP zones". PvE: "PvE", "P.V.E", "No PvP".
 */
export type PvpMode = 'pvp' | 'pve' | 'pvpve';

// "No PvP" / "NoPvP" / "Non-PvP" / "kein PvP" mean PvE, not both.
const NO_PVP = /(?:^|[^a-z])(?:no|non|kein)[\s_-]*pvp/gi;
const BOTH = /pv\W?p\W?v\W?e|pv\W?e\W?v\W?p/i;
const PVE = /p\.?v\.?-?e/i;
const PVP = /pvp/i;

export function pvpMode(name: string): PvpMode {
  if (BOTH.test(name)) return 'pvpve';
  const n = name.replace(NO_PVP, ' pve');
  const pve = PVE.test(n);
  const pvp = PVP.test(n);
  if (pve && pvp) return 'pvpve';
  return pve ? 'pve' : 'pvp';
}
