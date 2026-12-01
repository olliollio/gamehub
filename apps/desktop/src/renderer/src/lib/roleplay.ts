/**
 * Roleplay servers, recognised by their name: "RP", "Roleplay", "Role-Play", "Semi-RP",
 * "DayZRP" … "RP" only counts as a word of its own, so "RPG" or "Sharp" are not roleplay.
 * The server list has no description or tags that say it, so the name is all there is.
 */
const PATTERNS = [
  /(?:^|[^a-z0-9])(?:rp|roleplay|role[\s_-]?play(?:ing)?)(?:$|[^a-z0-9])/i,
  /dayzrp/i,
  /(?:semi|light|hard|heavy|serious|medium|pve|pvp)[\s_-]?rp(?:$|[^a-z0-9])/i,
  // Glued to a word in CamelCase: "StalkerRP", "AtlantisRp", "OrganicRP". Case-sensitive, so
  // "erps" or "Sc0rp's" do not count, and nothing may follow ("RPvPvE", "RPG").
  /[a-z.]R[Pp](?![A-Za-z0-9])/,
];

export function isRoleplay(name: string): boolean {
  return PATTERNS.some((p) => p.test(name));
}
