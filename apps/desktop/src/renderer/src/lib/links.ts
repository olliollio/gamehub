/** A piece of a server's text; `url` when it is a link. */
export interface TextPart {
  text: string;
  url?: string;
}

/** A web page on a real host name, without a user name in front that could pass for the site (the backend checks the same). */
export function isWebLink(url: string): boolean {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) && u.hostname.includes('.') && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** Splits a server's description at its links (Discord invites, websites), so they can be clicked. */
export function linkParts(text: string | null | undefined): TextPart[] {
  const all = text ?? '';
  const parts: TextPart[] = [];
  let done = 0;
  for (const m of all.matchAll(/\b(?:https?:\/\/|www\.|discord\.gg\/|discord\.com\/invite\/)[^\s<>"'`]+/gi)) {
    // Without trailing punctuation, and always with https://, so "discord.gg/x" and "https://discord.gg/x" are the same link.
    const shown = m[0].replace(/[).,;:!?\]}>»“”]+$/, '');
    const url = /^https?:\/\//i.test(shown) ? shown : `https://${shown}`;
    if (!isWebLink(url)) continue;
    if (m.index > done) parts.push({ text: all.slice(done, m.index) });
    parts.push({ text: shown, url });
    done = m.index + shown.length;
  }
  if (done < all.length) parts.push({ text: all.slice(done) });
  return parts;
}

/** The links in a server's description, once each. */
export function linksIn(text: string | null | undefined): string[] {
  return [...new Set(linkParts(text).flatMap((p) => p.url ?? []))];
}

/** The server's website, unless its description links it too or it is a Discord invite (the button next to Join opens that). */
export function websiteToShow(website: string | null | undefined, text: string | null | undefined): string | null {
  if (!website || discordInviteIn(website)) return null;
  const same = (url: string) => (isWebLink(url) ? new URL(url).href : url).replace(/^https?:\/\/(?:www\.)?|\/$/g, '');
  return linksIn(text).some((url) => same(url) === same(website)) ? null : website;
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
