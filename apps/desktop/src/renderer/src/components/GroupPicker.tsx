import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Map as MapIcon, type LucideIcon } from 'lucide-react';
import type { MapGroup } from '../lib/maps';
import { DropdownHeading, DropdownItem, DropdownPanel, DropdownSearch, DropdownSeparator, DropdownTrigger, listKeys, useDropdown } from './Dropdown';
import { locale, t } from '../lib/i18n';

export interface PickerGroup {
  label: string;
  /** `count`: servers with this value, shown on the right. */
  items: Array<{ id: string; label: string; count: number }>;
}

/** Dropdown for a long choice: a search box and the values in groups. `none` is the "no filter" value. */
export function GroupPicker({
  value,
  onChange,
  groups,
  none,
  noneLabel,
  icon,
  title,
  searchText,
  emptyText,
  valueLabel,
  footer,
}: {
  value: string;
  onChange: (v: string) => void;
  groups: PickerGroup[];
  none: string;
  noneLabel: string;
  icon: LucideIcon;
  title: string;
  searchText: string;
  emptyText: string;
  /** Label of the value while it is in no group (the list still loads). */
  valueLabel?: string;
  /** Small print under the options (a source credit, say). */
  footer?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useDropdown(root);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups
      .map((g) => ({ ...g, items: g.items.filter((m) => !q || m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)) }))
      .filter((g) => g.items.length > 0);
  }, [groups, query]);

  // Flat list of selectable values in display order, "no filter" first when there is no query.
  const flat = useMemo(() => [...(query ? [] : [none]), ...filtered.flatMap((g) => g.items.map((m) => m.id))], [filtered, query, none]);

  const label = useMemo(() => {
    if (value === none) return noneLabel;
    for (const g of groups) for (const m of g.items) if (m.id === value) return m.label;
    return valueLabel ?? value;
  }, [groups, value, none, noneLabel, valueLabel]);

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
      <DropdownTrigger open={open} onToggle={() => setOpen((o) => !o)} icon={icon} label={label} highlighted={value !== none} title={title} className="min-w-40 max-w-72" />
      <DropdownPanel open={open} className="w-72" onKeyDown={(e) => listKeys(e, flat.length, setActive, () => flat[active] && pick(flat[active]!), () => setOpen(false))}>
        <DropdownSearch inputRef={input} value={query} onChange={setQuery} placeholder={searchText} />
        <ul ref={list} role="listbox" aria-label={title} className="max-h-80 overflow-y-auto p-1.5">
          {!query && option(none, noneLabel)}
          {filtered.map((g, i) => (
            <li key={g.label}>
              <ul>
                {(i > 0 || !query) && <DropdownSeparator />}
                <DropdownHeading>{g.label}</DropdownHeading>
                {g.items.map((m) => option(m.id, m.label, m.count))}
              </ul>
            </li>
          ))}
          {flat.length === 0 && <li className="px-2.5 py-2 text-sm text-muted">{emptyText}</li>}
        </ul>
        {footer && <div className="border-t border-line/60 px-3 py-2 font-ui text-[10px] text-muted">{footer}</div>}
      </DropdownPanel>
    </div>
  );
}

/** Map filter: maps grouped (official, community, …). */
export function MapPicker({ value, onChange, groups }: { value: string; onChange: (v: string) => void; groups: MapGroup[] }) {
  return (
    <GroupPicker
      value={value}
      onChange={onChange}
      groups={groups.map((g) => ({ label: g.label, items: g.maps }))}
      none="all"
      noneLabel={t('All maps')}
      icon={MapIcon}
      title={t('Map')}
      searchText={t('Search map')}
      emptyText={t('No map found')}
    />
  );
}
