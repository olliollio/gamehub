import { useEffect, useMemo, useRef, useState } from 'react';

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
 * "Needs mod" filter: dropdown with a search box and a scrollable list of mods, most used first,
 * styled like the map picker. `value` is a Workshop id (exact mod) or free text (name contains).
 */
export function ModPicker({ value, onChange, mods }: { value: string; onChange: (v: string) => void; mods: ModChoice[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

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
    input.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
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

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') setOpen(false);
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      // Enter on a highlighted mod picks it; without a match the typed text filters by name.
      if (matches[active]) pick(matches[active]!.id);
      else if (query.trim()) pick(query.trim());
    }
  }

  return (
    <div ref={root} className="relative">
      <div className="flex">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          title="Only servers that use this mod"
          aria-label="Only servers with this mod"
          className={`flex w-48 items-center justify-between gap-2 rounded-md border bg-bg px-2.5 py-filter-y text-left text-sm outline-none focus:border-accent ${
            value ? 'border-accent text-ink' : 'border-line text-muted'
          }`}
        >
          <span className="truncate">{label}</span>
          {!value && <span className="text-xs text-muted">▾</span>}
        </button>
        {value && (
          <button type="button" onClick={() => onChange('')} title="Clear the mod filter" className="-ml-7 w-7 text-muted hover:text-ink">
            ×
          </button>
        )}
      </div>
      {open && (
        <div className="absolute top-full right-0 z-40 mt-1 w-80 overflow-hidden rounded-md border border-line bg-bg shadow-2xl" onKeyDown={onKeyDown}>
          <div className="border-b border-line p-2">
            <input
              ref={input}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search mod name or Workshop id"
              className="w-full rounded border border-line bg-bg px-2.5 py-1.5 text-sm text-ink outline-none placeholder:text-muted/60 focus:border-accent"
            />
          </div>
          <ul ref={list} className="max-h-80 overflow-y-auto py-1" role="listbox" aria-label="Mods">
            {matches.map((m, index) => (
              <li key={m.id} data-index={index}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(index)}
                  onClick={() => pick(m.id)}
                  className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-sm font-normal ${index === active ? 'bg-panel-2 text-ink' : 'text-ink/90'} ${
                    m.id === value ? 'text-accent' : ''
                  }`}
                >
                  <span className="truncate">{m.name}</span>
                  <span className="shrink-0 text-xs text-muted tabular-nums" title="Servers using it">
                    {m.servers.toLocaleString()}
                  </span>
                </button>
              </li>
            ))}
            {matches.length === 0 && (
              <li className="px-3 py-2 text-sm text-muted">{query.trim() ? 'No mod found. Press Enter to filter by this text.' : 'No mod lists loaded yet.'}</li>
            )}
          </ul>
          {matches.length === MAX_SHOWN && <div className="border-t border-line px-3 py-1.5 text-xs text-muted">Showing the {MAX_SHOWN} most used. Search to find others.</div>}
        </div>
      )}
    </div>
  );
}
