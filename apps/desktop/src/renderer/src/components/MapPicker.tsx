import { useEffect, useMemo, useRef, useState } from 'react';
import { Map as MapIcon } from 'lucide-react';
import type { MapGroup } from '../lib/maps';
import { DropdownHeading, DropdownItem, DropdownPanel, DropdownSearch, DropdownSeparator, DropdownTrigger, listKeys, useDropdown } from './Dropdown';
import { locale, t } from '../lib/i18n';

/** Map filter: dropdown with a search box, maps grouped (official, community, …). */
export function MapPicker({ value, onChange, groups }: { value: string; onChange: (v: string) => void; groups: MapGroup[] }) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useDropdown(root);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups
      .map((g) => ({ ...g, maps: g.maps.filter((m) => !q || m.label.toLowerCase().includes(q) || m.id.includes(q)) }))
      .filter((g) => g.maps.length > 0);
  }, [groups, query]);

  // Flat list of selectable values in display order, "all" first when there is no query.
  const flat = useMemo(() => [...(query ? [] : ['all']), ...filtered.flatMap((g) => g.maps.map((m) => m.id))], [filtered, query]);

  const label = useMemo(() => {
    if (value === 'all') return t('All maps');
    for (const g of groups) for (const m of g.maps) if (m.id === value) return m.label;
    return value;
  }, [groups, value]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    // The panel mounts in this render; focus once it is in the page.
    requestAnimationFrame(() => input.current?.focus());
  }, [open]);

  useEffect(() => setActive(0), [query]);

  // Keep the highlighted row visible while moving with the arrow keys.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  function pick(id: string) {
    onChange(id);
    setOpen(false);
  }

  const option = (id: string, text: string, count?: number) => {
    const index = flat.indexOf(id);
    return (
      <DropdownItem
        key={id}
        index={index}
        label={text}
        meta={count?.toLocaleString(locale())}
        selected={id === value}
        active={index === active}
        onPoint={() => setActive(index)}
        onSelect={() => pick(id)}
      />
    );
  };

  return (
    <div ref={root} className="relative">
      <DropdownTrigger open={open} onToggle={() => setOpen((o) => !o)} icon={MapIcon} label={label} highlighted={value !== 'all'} title={t('Map')} className="min-w-40 max-w-72" />
      <DropdownPanel open={open} className="w-72" onKeyDown={(e) => listKeys(e, flat.length, setActive, () => flat[active] && pick(flat[active]!), () => setOpen(false))}>
        <DropdownSearch inputRef={input} value={query} onChange={setQuery} placeholder={t('Search map')} />
        <ul ref={list} role="listbox" aria-label={t('Maps')} className="max-h-80 overflow-y-auto p-1.5">
          {!query && option('all', t('All maps'))}
          {filtered.map((g, i) => (
            <li key={g.label}>
              <ul>
                {(i > 0 || !query) && <DropdownSeparator />}
                <DropdownHeading>{g.label}</DropdownHeading>
                {g.maps.map((m) => option(m.id, m.label, m.count))}
              </ul>
            </li>
          ))}
          {flat.length === 0 && <li className="px-2.5 py-2 text-sm text-muted">{t('No map found')}</li>}
        </ul>
      </DropdownPanel>
    </div>
  );
}
