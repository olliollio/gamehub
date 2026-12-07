import { t } from './i18n';
/** Map ids as servers report them (lower-cased) → display names and grouping for the map filter. */
export const OFFICIAL_MAPS: Record<string, string> = {
  chernarusplus: 'Chernarus',
  enoch: 'Livonia',
  sakhal: 'Sakhal',
  nasdara: 'Nasdara (Badlands)',
};

export const FAMOUS_MOD_MAPS: Record<string, string> = {
  deerisle: 'Deer Isle',
  namalsk: 'Namalsk',
  banov: 'Banov',
  bitterroot: 'Bitterroot',
  esseker: 'Esseker',
};

export const mapId = (map: string): string => map.trim().toLowerCase();

export function mapLabel(id: string): string {
  return OFFICIAL_MAPS[id] ?? FAMOUS_MOD_MAPS[id] ?? id;
}

export interface MapGroup {
  label: string;
  maps: Array<{ id: string; label: string; count: number }>;
}

/** Official maps, then well-known community maps, then everything else; each group by server count. */
export function groupMaps(counts: Map<string, number>): MapGroup[] {
  const entries = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const pick = (filter: (id: string) => boolean) =>
    entries.filter(([id]) => filter(id)).map(([id, count]) => ({ id, label: mapLabel(id), count }));
  return [
    { label: t('Official maps'), maps: pick((id) => id in OFFICIAL_MAPS) },
    { label: t('Popular mod maps'), maps: pick((id) => id in FAMOUS_MOD_MAPS) },
    { label: t('Other maps'), maps: pick((id) => !(id in OFFICIAL_MAPS) && !(id in FAMOUS_MOD_MAPS)) },
  ].filter((g) => g.maps.length > 0);
}
