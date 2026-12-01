import { extractDiscordInvites, type ServerDiscord } from '@gamehub/dayz-core';

/** What Discord said about an invite code. */
export interface InviteState {
  /** Discord server name; null when the invite is dead. */
  name: string | null;
  valid: boolean;
  checkedAt: number;
}

/** Mods used by more servers than this are general mods; their Discord is the mod author's. */
export const SERVER_MOD_MAX_USERS = 20;
const VALID_TTL_MS = 7 * 86_400_000;
const INVALID_TTL_MS = 30 * 86_400_000;
/** Words too common in server, mod and Discord names to tie them together. */
const STOP_WORDS = new Set([
  'dayz', 'server', 'servers', 'mods', 'modded', 'modpack', 'pack', 'community', 'files', 'core', 'official',
  'chernarus', 'livonia', 'namalsk', 'sakhal', 'deerisle', 'banov', 'esseker', 'takistan', 'pripyat',
  'vanilla', 'hardcore', 'survival', 'roleplay', 'stalker', 'zone', 'zombie', 'zombies', 'gaming', 'discord',
  'solo', 'duo', 'trio', 'squad', 'loot', 'wipe', 'wiped', 'main', 'the', 'and',
]);

const squash = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const words = (t: string) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !STOP_WORDS.has(w));

/**
 * Finds a server's Discord: an invite in the server name, else one in the Workshop
 * description of a server-specific mod (used by few servers) that clearly belongs to this
 * server, because the invite code, the mod title or the Discord server's name shares a
 * word with the server name. Only invites Discord confirmed as alive are published.
 */
export class DiscordDirectory {
  private readonly invites = new Map<string, InviteState>();

  constructor(private readonly now: () => number = Date.now) {}

  restore(saved: Record<string, InviteState> | undefined): void {
    for (const [code, s] of Object.entries(saved ?? {})) {
      if (s && typeof s.valid === 'boolean' && typeof s.checkedAt === 'number') this.invites.set(code, s);
    }
  }

  snapshot(): Record<string, InviteState> {
    return Object.fromEntries(this.invites);
  }

  get size(): { checked: number; valid: number } {
    let valid = 0;
    for (const s of this.invites.values()) if (s.valid) valid++;
    return { checked: this.invites.size, valid };
  }

  record(code: string, name: string | null, valid: boolean): void {
    this.invites.set(code, { name: name ? name.slice(0, 100) : null, valid, checkedAt: this.now() });
  }

  /** Candidate invites, unchecked first, then the oldest checks that are due again. */
  due(candidates: Iterable<string>, limit: number): string[] {
    const now = this.now();
    const unknown: string[] = [];
    const stale: Array<[string, number]> = [];
    for (const code of new Set(candidates)) {
      const s = this.invites.get(code);
      if (!s) unknown.push(code);
      else if (now - s.checkedAt > (s.valid ? VALID_TTL_MS : INVALID_TTL_MS)) stale.push([code, s.checkedAt]);
    }
    stale.sort((a, b) => a[1] - b[1]);
    return [...unknown, ...stale.map(([c]) => c)].slice(0, limit);
  }

  /** Invite codes worth asking Discord about for this server. */
  candidates(serverName: string, mods: Array<{ users: number; discord: string[] | undefined }>): string[] {
    const codes = extractDiscordInvites(serverName);
    for (const m of mods) if (m.users <= SERVER_MOD_MAX_USERS) codes.push(...(m.discord ?? []));
    return codes;
  }

  /** The server's Discord, or null when none is known for sure. */
  pick(serverName: string, mods: Array<{ users: number; title: string | null; discord: string[] | undefined }>): ServerDiscord | null {
    for (const code of extractDiscordInvites(serverName)) {
      const s = this.invites.get(code);
      if (s?.valid) return { code, name: s.name };
    }
    const name = squash(serverName);
    const nameWords = new Set(words(serverName));
    const matches = new Map<string, ServerDiscord>();
    for (const m of mods) {
      if (m.users > SERVER_MOD_MAX_USERS) continue;
      for (const code of m.discord ?? []) {
        const s = this.invites.get(code);
        if (!s?.valid) continue;
        const codeMatch = squash(code).length >= 4 && name.includes(squash(code));
        const titleMatch = words(m.title ?? '').some((w) => nameWords.has(w) || name.includes(w));
        const guildMatch = words(s.name ?? '').some((w) => nameWords.has(w) || name.includes(w));
        if (codeMatch || titleMatch || guildMatch) matches.set(squash(s.name ?? code), { code, name: s.name });
      }
    }
    // Two different communities match: better nothing than the wrong one.
    return matches.size === 1 ? [...matches.values()][0]! : null;
  }
}

/** Asks Discord about one invite (public endpoint, no key). `retryAfterMs` when rate limited. */
export async function lookupInvite(
  code: string,
  doFetch: typeof fetch = fetch,
): Promise<{ valid: boolean; name: string | null } | { retryAfterMs: number } | null> {
  try {
    const res = await doFetch(`https://discord.com/api/v10/invites/${encodeURIComponent(code)}`, { signal: AbortSignal.timeout(10_000) });
    if (res.status === 404) return { valid: false, name: null };
    if (res.status === 429) {
      const body = (await res.json().catch(() => ({}))) as { retry_after?: number };
      return { retryAfterMs: Math.max(5_000, Math.ceil((body.retry_after ?? 30) * 1000)) };
    }
    if (!res.ok) return null;
    const body = (await res.json()) as { guild?: { name?: string } };
    const name = typeof body.guild?.name === 'string' ? body.guild.name : null;
    // Group-DM invites have no guild; they are not a server community.
    return name ? { valid: true, name } : { valid: false, name: null };
  } catch {
    return null;
  }
}
