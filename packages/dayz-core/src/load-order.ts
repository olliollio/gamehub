/** Community Framework – nearly every modded server needs it, and it must load first. */
export const CF_ID = '1559212036';
/** Dabs Framework – required by DayZ Expansion. */
export const DABS_ID = '2545327648';

/**
 * Mods that must load before everything else to avoid script-compile crashes.
 * The order inside this list matters (CF before its dependents).
 */
export const MOD_LOAD_PRIORITY: readonly string[] = [
  CF_ID,
  DABS_ID,
  '2116157322', // DayZ Expansion Licensed
  '2291785437', // DayZ Expansion Core
  '2572331007', // DayZ Expansion Bundle
  '2291785308', // DayZ Expansion Animations
  '2793893086', // DayZ Expansion Animations (alternate id)
  '1564026768', // Community Online Tools (old id)
  '1646187754', // Community Online Tools
  '3171576913', // MuchFramework
];

export const EXPANSION_MOD_IDS: ReadonlySet<string> = new Set([
  '2116157322',
  '2291785437',
  '2572331007',
  '2291785308',
  '2793893086',
  '2576460232',
  '2792984177',
  '2792984722',
]);

export interface LoadOrderResult {
  ordered: string[];
  /** Frameworks added because dependent mods need them but the server list omitted them. */
  injected: string[];
}

/**
 * Puts framework mods first and adds frameworks that servers commonly leave out of
 * their advertised list. A framework is only injected when it is installed locally;
 * Dabs only when an Expansion mod is present, because some non-Expansion servers
 * reject clients that load it.
 */
export function resolveLoadOrder(modIds: string[], isInstalled: (id: string) => boolean): LoadOrderResult {
  const ids = [...new Set(modIds.map((id) => String(id).trim()).filter(Boolean))];
  const present = new Set(ids);
  const injected: string[] = [];

  if (ids.length > 0 && !present.has(CF_ID) && isInstalled(CF_ID)) injected.push(CF_ID);
  const needsDabs = ids.some((id) => EXPANSION_MOD_IDS.has(id));
  if (needsDabs && !present.has(DABS_ID) && isInstalled(DABS_ID)) injected.push(DABS_ID);

  const all = [...ids, ...injected];
  const allSet = new Set(all);
  const priority = MOD_LOAD_PRIORITY.filter((id) => allSet.has(id));
  const prioritySet = new Set(priority);
  return { ordered: [...priority, ...all.filter((id) => !prioritySet.has(id))], injected };
}
