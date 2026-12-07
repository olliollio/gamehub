import { useEffect, useMemo, useRef, useState } from 'react';
import { PackageSearch } from 'lucide-react';
import { DropdownItem, DropdownPanel, DropdownSearch, DropdownTrigger, listKeys, useDropdown } from './Dropdown';
import { locale, t } from '../lib/i18n';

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
 * Several mods can be ticked; the menu stays open while picking. Each entry of `value` is a
 * Workshop id (exact mod) or free text (name contains).
 */
export function ModPicker({ value, onChange, mods }: { value: string[]; onChange: (v: string[]) => void; mods: ModChoice[] }) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useDropdown(root);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const chosen = useMemo(() => new Set(value), [value]);

  const matches = useMemo(() => {
    const q = normalizeModName(query);
    const found = q ? mods.filter((m) => normalizeModName(m.name).includes(q) || m.id === q) : mods;
    // Ticked mods move to the top right away (the rows slide there), so they stay in sight and can be unticked.
    return [...found.filter((m) => chosen.has(m.id)), ...found.filter((m) => !chosen.has(m.id))].slice(0, MAX_SHOWN);
  }, [mods, query, chosen]);

  const label = useMemo(() => {
    if (value.length === 0) return t('Needs mod…');
    const name = (v: string) => mods.find((m) => m.id === v)?.name ?? `“${v}”`;
    return value.length === 1 ? name(value[0]!) : `${name(value[0]!)} +${value.length - 1}`;
  }, [mods, value]);

  /** Free-text entries (no Workshop id), shown above the list so they can be removed again. */
  const textEntries = value.filter((v) => !mods.some((m) => m.id === v));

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

  function toggle(v: string) {
    onChange(chosen.has(v) ? value.filter((x) => x !== v) : [...value, v]);
    // A click moves the focus to the row; put it back so typing searches on.
    input.current?.focus();
  }

  // Enter on a highlighted mod ticks it; without a match the typed text is added as a name filter.
  const onEnter = () => {
    if (matches[active]) toggle(matches[active]!.id);
    else if (query.trim() && !chosen.has(query.trim())) {
      onChange([...value, query.trim()]);
      setQuery('');
    }
  };

  return (
    <div ref={root} className="relative">
      <DropdownTrigger
        open={open}
        onToggle={() => setOpen((o) => !o)}
        icon={PackageSearch}
        label={<span className={value ? '' : 'text-muted'}>{label}</span>}
        highlighted={value.length > 0}
        title={t('Only servers that use all of these mods')}
        className="min-w-44 max-w-72"
        onClear={value.length > 0 ? () => onChange([]) : undefined}
        clearTitle={t('Clear the mod filter')}
      />
      <DropdownPanel open={open} align="right" className="w-80" onKeyDown={(e) => listKeys(e, matches.length, setActive, onEnter, () => setOpen(false))}>
        <DropdownSearch inputRef={input} value={query} onChange={setQuery} placeholder={t('Search mod name or Workshop id')} />
        {value.length > 0 && (
          <div className="flex items-center gap-2 border-b border-dropdown-line px-3 py-1.5 text-xs text-muted">
            <span className="flex-1">
              {t('{n} chosen · servers need all of them', { n: value.length })}
            </span>
            <button type="button" onClick={() => onChange([])} className="rounded-dropdown-item px-1.5 py-0.5 hover:bg-dropdown-highlight hover:text-ink">
              {t('Clear')}
            </button>
          </div>
        )}
        <ul ref={list} className="max-h-80 overflow-y-auto p-1.5" role="listbox" aria-multiselectable="true" aria-label={t('Mods')}>
          {textEntries.map((entry) => (
            <DropdownItem key={`text:${entry}`} label={t('Name contains “{text}”', { text: entry })} selected active={false} onPoint={() => setActive(-1)} onSelect={() => toggle(entry)} />
          ))}
          {matches.map((m, index) => (
            <DropdownItem
              key={m.id}
              layout
              index={index}
              label={m.name}
              meta={m.servers.toLocaleString(locale())}
              selected={chosen.has(m.id)}
              active={index === active}
              onPoint={() => setActive(index)}
              onSelect={() => toggle(m.id)}
            />
          ))}
          {matches.length === 0 && (
            <li className="px-2.5 py-2 text-sm text-muted">{query.trim() ? t('No mod found. Press Enter to filter by this text.') : t('No mod lists loaded yet.')}</li>
          )}
        </ul>
        {matches.length === MAX_SHOWN && <div className="border-t border-dropdown-line px-3 py-1.5 text-xs text-muted">{t('Showing the {n} most used. Search to find others.', { n: MAX_SHOWN })}</div>}
      </DropdownPanel>
    </div>
  );
}
