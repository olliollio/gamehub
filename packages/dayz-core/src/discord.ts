/** Discord invite codes in free text: discord.gg/abc, discord.com/invite/abc, discordapp.com/invite/abc. */
const INVITE = /(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([A-Za-z0-9-]{2,32})/gi;

/** Every distinct invite code in `text`, in order of appearance (at most 5). */
export function extractDiscordInvites(text: string | null | undefined): string[] {
  if (!text) return [];
  const codes: string[] = [];
  for (const m of text.matchAll(INVITE)) {
    const code = m[1]!;
    if (!codes.some((c) => c.toLowerCase() === code.toLowerCase())) codes.push(code);
    if (codes.length >= 5) break;
  }
  return codes;
}

export function isDiscordInviteCode(code: string): boolean {
  return /^[A-Za-z0-9-]{2,32}$/.test(code);
}

/** A server's Discord as the server list publishes it. */
export interface ServerDiscord {
  /** Invite code; the link is https://discord.gg/<code>. */
  code: string;
  /** Name of the Discord server, as Discord reports it for the invite. */
  name: string | null;
}
