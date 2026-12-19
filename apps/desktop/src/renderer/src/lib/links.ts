/** Links in a server's description (Discord invites, websites), so they can be copied with one click. */
export function linksIn(text: string | null | undefined): string[] {
  const found = (text ?? '').match(/\b(?:https?:\/\/|www\.|discord\.gg\/|discord\.com\/invite\/)[^\s<>"'`]+/gi) ?? [];
  // Without trailing punctuation, and always with https://, so "discord.gg/x" and "https://discord.gg/x" count once.
  const clean = found.map((u) => u.replace(/[).,;:!?\]}>»“”]+$/, '')).map((u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`));
  return [...new Set(clean)];
}

/**
 * The first Discord invite code in a server's text (discord.gg/abc, discord.com/invite/abc), for the
 * Discord button next to Join when the server list knows none (same pattern as dayz-core's).
 */
export function discordInviteIn(...texts: (string | null | undefined)[]): string | null {
  for (const text of texts) {
    const m = /(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([A-Za-z0-9-]{2,32})/i.exec(text ?? '');
    if (m) return m[1]!;
  }
  return null;
}
