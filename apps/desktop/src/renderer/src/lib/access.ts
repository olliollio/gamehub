/**
 * Whitelist servers, recognised by their name: "Whitelist", "Whitelisted", "White-List", "[WL]".
 * Most games do not report a whitelist (only Project Zomboid does), so for the others the name
 * is all there is. "No whitelist", "Non-WL", "Whitelist off" … do not count.
 */
const MENTION = [/white[\s_-]?list(?:ed)?/gi, /(?<![A-Za-z0-9])WL(?![A-Za-z0-9])/g];
/** Words right before the mention that turn it around: "no whitelist", "keine Whitelist", "sin whitelist". */
const BEFORE = /(?:^|[^a-z])(?:no|non|not|without|un|kein\w*|ohne|sin|sans|bez|без)[\s_.:-]*$/i;
/** … and right after it: "whitelist off", "WL: no". */
const AFTER = /^[\s_.:-]*(?:off|free|optional|no|none|soon)(?:$|[^a-z])/i;

export function isWhitelistByName(name: string): boolean {
  for (const pattern of MENTION) {
    for (const m of name.matchAll(pattern)) {
      const start = m.index ?? 0;
      if (BEFORE.test(name.slice(Math.max(0, start - 12), start))) continue;
      if (AFTER.test(name.slice(start + m[0].length))) continue;
      return true;
    }
  }
  return false;
}
