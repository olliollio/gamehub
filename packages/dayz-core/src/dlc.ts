/**
 * DayZ DLCs a server can require. A server running DLC content says so twice: the keyword
 * `isDLC<bit>` in its Steam/A2S keywords and the same bit in the DLC flags of its A2S_RULES blob.
 * Checked on the live list (2026-12-04): every Sakhal server carries isDLC2, every Nasdara
 * server isDLC4. Livonia (bit 1) is free for every DayZ owner now, so it is not listed.
 */
export interface DayZDlc {
  id: 'frostline' | 'badlands';
  name: string;
  /** Bit in the server's DLC flags (`isDLC<bit>` keyword). */
  bit: number;
  steamAppId: number;
}

export const DAYZ_DLCS: readonly DayZDlc[] = [
  { id: 'frostline', name: 'DayZ Frostline', bit: 2, steamAppId: 2968040 },
  { id: 'badlands', name: 'DayZ Badlands', bit: 4, steamAppId: 3816030 },
];

/** DLCs the server needs, from its keywords (list) or its rules' DLC flags (live query). */
export function requiredDlcs(keywords: string[], dlcFlags = 0): DayZDlc['id'][] {
  return DAYZ_DLCS.filter((d) => keywords.includes(`isDLC${d.bit}`) || (dlcFlags & d.bit) !== 0).map((d) => d.id);
}
