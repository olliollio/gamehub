import { useEffect, useMemo, useRef, useState } from 'react';
import { PackageSearch } from 'lucide-react';
import { DropdownItem, DropdownPanel, DropdownSearch, DropdownTrigger, listKeys, useDropdown } from './Dropdown';

export interface ModChoice {
  id: string;
  name: string;
  /** Servers in the list that use this mod. */
  servers: number;
}

/**
 * Mod names are written every which way ("PlantableFlora", "Plantable_Flora", "plantable flora"):
 * compare without case, spaces, dashes, underscores and dots.
 */
export function normalizeModName(text: string): string {
  return text.toLowerCase().replace(/[\s_.-]+/g, '');
}

/** How many matches are drawn at once; the search narrows the rest down. */
const MAX_SHOWN = 200;

/**
 * "Needs mod" filter: dropdown with a search box and a scrollable list of mods, most used first.
 * `value` is a Workshop id (exact mod) or free text (name contains).
 */
export function ModPicker({ value, onChange, mods }: { value: string; onChange: (v: string) => void; mods: ModChoice[] }) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useDropdown(root);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const matches = useMemo(() => {
    const q = normalizeModName(query);
    return (q ? mods.filter((m) => normalizeModName(m.name).includes(q) || m.id === q) : mods).slice(0, MAX_SHOWN);
  }, [mods, query]);

  const label = useMemo(() => {
    if (!value) return 'Needs mod…';
    const exact = mods.find((m) => m.id === value);
    return exact ? exact.name : `“${value}”`;
  }, [mods, value]);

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

  function pick(v: string) {
    onChange(v);
    setOpen(false);
  }

  // Enter on a highlighted mod picks it; without a match the typed text filters by name.
  const onEnter = () => {
    if (matches[active]) pick(matches[active]!.id);
    else if (query.trim()) pick(query.trim());
  };

  return (
    <div ref={root} className="relative">
      <DropdownTrigger
        open={open}
        onToggle={() => setOpen((o) => !o)}
        icon={PackageSearch}
        label={<span className={value ? '' : 'text-muted'}>{label}</span>}
        highlighted={!!value}
        title="Only servers that use this mod"
        className="w-44"
        onClear={value ? () => onChange('') : undefined}
        clearTitle="Clear the mod filter"
      />
      <DropdownPanel open={open} align="right" className="w-80" onKeyDown={(e) => listKeys(e, matches.length, setActive, onEnter, () => setOpen(false))}>
        <DropdownSearch inputRef={input} value={query} onChange={setQuery} placeholder="Search mod name or Workshop id" />
        <ul ref={list} className="max-h-80 overflow-y-auto p-1.5" role="listbox" aria-label="Mods">
          {matches.map((m, index) => (
            <DropdownItem
              key={m.id}
              index={index}
              label={m.name}
              meta={m.servers.toLocaleString()}
              selected={m.id === value}
              active={index === active}
              onPoint={() => setActive(index)}
              onSelect={() => pick(m.id)}
            />
          ))}
          {matches.length === 0 && (
            <li className="px-2.5 py-2 text-sm text-muted">{query.trim() ? 'No mod found. Press Enter to filter by this text.' : 'No mod lists loaded yet.'}</li>
          )}
        </ul>
        {matches.length === MAX_SHOWN && <div className="border-t border-dropdown-line px-3 py-1.5 text-xs text-muted">Showing the {MAX_SHOWN} most used. Search to find others.</div>}
      </DropdownPanel>
    </div>
  );
}
