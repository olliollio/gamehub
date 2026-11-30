import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapGroup } from '../lib/maps';

/** Map filter: dropdown with a search box, grouped like the native select it replaces. */
export function MapPicker({ value, onChange, groups }: { value: string; onChange: (v: string) => void; groups: MapGroup[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups
      .map((g) => ({ ...g, maps: g.maps.filter((m) => !q || m.label.toLowerCase().includes(q) || m.id.includes(q)) }))
      .filter((g) => g.maps.length > 0);
  }, [groups, query]);

  // Flat list of selectable values in display order, "all" first when there is no query.
  const flat = useMemo(() => [...(query ? [] : ['all']), ...filtered.flatMap((g) => g.maps.map((m) => m.id))], [filtered, query]);

  const label = useMemo(() => {
    if (value === 'all') return 'All maps';
    for (const g of groups) for (const m of g.maps) if (m.id === value) return m.label;
    return value;
  }, [groups, value]);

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

  function pick(id: string) {
    onChange(id);
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') setOpen(false);
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, flat.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && flat[active]) pick(flat[active]!);
  }

  const option = (id: string, text: string, count?: number) => {
    const index = flat.indexOf(id);
    return (
      <li key={id}>
        <button
          type="button"
          onMouseEnter={() => setActive(index)}
          onClick={() => pick(id)}
          className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-sm font-normal ${index === active ? 'bg-panel-2 text-ink' : 'text-ink/90'} ${
            id === value ? 'text-accent' : ''
          }`}
        >
          <span className="truncate">{text}</span>
          {count !== undefined && <span className="shrink-0 text-xs text-muted tabular-nums">{count.toLocaleString()}</span>}
        </button>
      </li>
    );
  };

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-52 items-center justify-between gap-2 rounded-md border border-line bg-bg px-2.5 py-filter-y text-left text-sm text-ink outline-none focus:border-accent"
      >
        <span className="truncate">{label}</span>
        <span className="text-xs text-muted">▾</span>
      </button>
      {open && (
        <div className="absolute top-full left-0 z-40 mt-1 w-72 overflow-hidden rounded-md border border-line bg-bg shadow-2xl" onKeyDown={onKeyDown}>
          <div className="border-b border-line p-2">
            <input
              ref={input}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search map"
              className="w-full rounded border border-line bg-bg px-2.5 py-1.5 text-sm text-ink outline-none placeholder:text-muted/60 focus:border-accent"
            />
          </div>
          <ul className="max-h-80 overflow-y-auto py-1">
            {!query && option('all', 'All maps')}
            {filtered.map((g) => (
              <li key={g.label}>
                <div className="px-3 pt-2 pb-1 text-[11px] uppercase tracking-wide text-muted">{g.label}</div>
                <ul>{g.maps.map((m) => option(m.id, m.label, m.count))}</ul>
              </li>
            ))}
            {flat.length === 0 && <li className="px-3 py-2 text-sm text-muted">No map found</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
