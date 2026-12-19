/** Links in a server's description (Discord invites, websites), so they can be copied with one click. */
export function linksIn(text: string | null | undefined): string[] {
  const found = (text ?? '').match(/\b(?:https?:\/\/|www\.|discord\.gg\/|discord\.com\/invite\/)[^\s<>"'`]+/gi) ?? [];
  // Without trailing punctuation, and always with https://, so "discord.gg/x" and "https://discord.gg/x" count once.
  const clean = found.map((u) => u.replace(/[).,;:!?\]}>»“”]+$/, '')).map((u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`));
  return [...new Set(clean)];
}
