/**
 * ARK: Survival Ascended servers are on Epic Online Services, not in Steam's server list, and do
 * not answer Steam's A2S queries. GameHub gets them from LauncherDB's public feed
 * (`/v1/servers?game=asa`, Dec 2026: all official servers and the community servers hosted at
 * Nitrado), which carries everything below. See apps/desktop/src-tauri/src/ark.rs.
 */

/** Platforms the feed names: PC (Steam), WINGDK (the Xbox app on Windows), XSX (Xbox), PS5. */
export type ArkPlatform = 'PC' | 'WINGDK' | 'XSX' | 'PS5';

export interface ArkServerInfo {
  /** Run by the game's makers (Studio Wildcard). */
  official: boolean | null;
  /** True for PvE, false for PvP. */
  pve: boolean | null;
  password: boolean | null;
  battleye: boolean | null;
  /** Platforms that can join; GameHub lists only servers that take PC players. */
  platforms: ArkPlatform[];
  /** Part of a cluster (characters and dinos can travel between its servers). */
  cluster: boolean;
  /** In-game day. */
  day: number | null;
  /** CurseForge mods the server runs (the game downloads them when joining). */
  modCount: number;
}

/** Players of other platforms can join too (consoles or the Xbox app). */
export function arkCrossplay(platforms: readonly string[]): boolean {
  return platforms.some((p) => p !== 'PC');
}

/**
 * What ARK's console takes to join a server ("open 1.2.3.4:7777"); the password goes behind a
 * question mark ("open 1.2.3.4:7777?secret").
 */
export function arkJoinCommand(address: string, password?: string | null): string {
  const pw = password?.trim();
  return pw ? `open ${address}?${pw}` : `open ${address}`;
}
