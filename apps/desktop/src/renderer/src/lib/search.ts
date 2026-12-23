import { isRoleplay } from './roleplay';

/** What the search box looks in: the server's name, its address and per game more (ARK: the map). */
export interface Searchable {
  name: string;
  address: string;
  also?: string;
  /** The game itself says it is a roleplay server (Rust); else the name tells. */
  roleplay?: boolean;
}

/** "role play", "Role-Play", "roleplaying" as words of their own, anywhere in the search. */
const ROLEPLAY = /(?:^|\s)role[\s_-]?play(?:ing)?(?=\s|$)/;

/**
 * The search box as a check for one server, or null when it is empty. The text has to be in the
 * name, address or map as typed. Roleplay servers mostly call themselves "RP", so any spelling of
 * "roleplay" finds them all (Olli, 2026-12-23); the rest of the search still has to fit ("role play livonia").
 */
export function searchFor(search: string): ((s: Searchable) => boolean) | null {
  const q = search.trim().toLowerCase();
  if (!q) return null;
  const has = (s: Searchable, text: string) => s.name.toLowerCase().includes(text) || s.address.includes(text) || !!s.also?.toLowerCase().includes(text);
  if (!ROLEPLAY.test(q)) return (s) => has(s, q);
  const rest = q.replace(ROLEPLAY, ' ').split(/\s+/).filter(Boolean);
  return (s) => has(s, q) || ((s.roleplay || isRoleplay(s.name)) && rest.every((word) => has(s, word)));
}
