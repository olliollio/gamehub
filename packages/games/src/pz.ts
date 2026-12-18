/**
 * Project Zomboid: public dedicated servers from Steam's list. GameHub gets the list from LauncherDB
 * (gamehubdb.io, `/v1/servers?game=pz`), the GameHub service as the fallback (see
 * apps/desktop/src-tauri/src/pz.rs). The game downloads a server's Workshop mods itself when it
 * joins, so GameHub only shows how many there are.
 *
 * Steam's `gametype` for Project Zomboid is a ";"-separated row of words, e.g.
 * ";modded;closed;pvp;VERSION:42.23.0":
 *   hidden / hosted   a friends' game (not in the in-game browser) or one run from a player's own
 *                     game: left out of every list
 *   modded / vanilla  Workshop mods or not
 *   pvp               PvP on (absent: off)
 *   closed            whitelist only (players need an account on the server)
 *   VERSION:<build>   the real build; A2S's version field always says 1.0.0.0
 * (LauncherDB's probe of Dec 2026, launcherdb/pz.py.)
 */

export interface PzServerInfo {
  /** PvP on; false = PvE; null when not known. */
  pvp: boolean | null;
  /** Workshop mods on the server. */
  modded: boolean | null;
  /** Whitelist only: only players with an account on the server get in. */
  whitelist: boolean | null;
  password: boolean | null;
  /** Number of mods, where known. */
  modCount?: number | null;
  /** Last wipe "YYYY-MM-DD", where known. */
  wipeDate?: string | null;
}

export interface PzKeywords {
  pvp: boolean | null;
  modded: boolean | null;
  whitelist: boolean | null;
  build: string | null;
  /** Friends' game or player-hosted: not a public dedicated server. */
  leftOut: boolean;
}

const BUILD = /^\d+(?:\.\d+){0,3}(?:-[\w.]+)?$/;

/** Reads Steam's `gametype` of a Project Zomboid server (see above). Keywords split at "," are joined first. */
export function parsePzKeywords(raw: string | string[]): PzKeywords {
  const text = Array.isArray(raw) ? raw.join(',') : raw;
  const words = text
    .split(/[;,]/)
    .map((w) => w.trim())
    .filter(Boolean);
  const lower = new Set(words.map((w) => w.toLowerCase()));
  let build: string | null = null;
  for (const w of words) {
    if (w.toUpperCase().startsWith('VERSION:')) {
      const v = w.slice(8).trim();
      build = BUILD.test(v) ? v : null;
      break;
    }
  }
  return {
    pvp: words.length ? lower.has('pvp') : null,
    modded: lower.has('modded') ? true : lower.has('vanilla') ? false : null,
    whitelist: words.length ? lower.has('closed') : null,
    build,
    leftOut: lower.has('hidden') || lower.has('hosted'),
  };
}

/** "42" from "42.13.1": the game's big build line, which players pick in Steam's betas. */
export function pzBranch(version: string | null | undefined): string | null {
  const m = (version ?? '').trim().match(/^(\d+)\./);
  return m ? m[1]! : null;
}
