import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Pin, PinOff, Search, X } from 'lucide-react';

/** A filter that is switched on, shown as a removable chip in the search bar. */
export interface ActiveFilter {
  key: string;
  label: string;
  clear: () => void;
}

/** A server under "Jump back in": recently played or a favourite, opened with one click or Enter. */
export interface JumpBackServer {
  address: string;
  /** Unknown for some old saved servers; the server is then asked on its game port. */
  queryPort?: number;
  name: string;
  /** Second line, e.g. "38/60 · Chernarus". */
  detail: string;
  kind: 'Played' | 'Favourite';
  online: boolean;
}

/**
 * Search bar of the Browse page. Normally only the bar is visible; focusing it (or Ctrl+K) opens a
 * panel with all filters and the servers to jump back into. Filters that are on stay visible as
 * chips in the bar. "Pin filters" shows the filters permanently under the bar instead.
 */
export function SearchBar({
  value,
  onChange,
  activeFilters,
  onClearAll,
  filters,
  jumpBack,
  onOpenServer,
  pinned,
  onPinnedChange,
  actions,
}: {
  value: string;
  onChange: (v: string) => void;
  activeFilters: ActiveFilter[];
  onClearAll: () => void;
  /** The filter controls (dropdowns and chips). */
  filters: ReactNode;
  jumpBack: JumpBackServer[];
  onOpenServer: (address: string, queryPort?: number) => void;
  pinned: boolean;
  onPinnedChange: (pinned: boolean) => void;
  /** Buttons at the right end of the bar (e.g. reload). */
  actions?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const reduceMotion = useReducedMotion();

  // Ctrl+K (or Cmd+K) focuses the search from anywhere on the page, but only while it is visible.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && input.current?.offsetParent) {
        e.preventDefault();
        input.current.focus();
        input.current.select();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A click outside the bar and its panel closes the panel. Dropdowns inside it are part of it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => setActive(-1), [open]);

  function close() {
    setOpen(false);
    input.current?.blur();
  }

  function openServer(s: JumpBackServer) {
    close();
    onOpenServer(s.address, s.queryPort);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      if (e.defaultPrevented) return;
      // First Esc clears the text, the next one closes the panel.
      if (value && e.target === input.current) onChange('');
      else close();
      return;
    }
    if (!open || jumpBack.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      // Only when the arrow keys are not used by a dropdown inside the panel.
      if (e.target !== input.current && !(e.target as HTMLElement).dataset.jump) return;
      e.preventDefault();
      setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % jumpBack.length : i <= 0 ? jumpBack.length - 1 : i - 1));
    } else if (e.key === 'Enter') {
      if (active >= 0 && jumpBack[active]) {
        e.preventDefault();
        openServer(jumpBack[active]);
      } else if (e.target === input.current) {
        close();
      }
    }
  }

  const panelOpen = open && !pinned;

  return (
    <div ref={root} className="relative" onKeyDown={onKeyDown}>
      <div className="flex items-center gap-3">
        <div
          className={`flex min-w-0 flex-1 cursor-text flex-wrap items-center gap-1.5 rounded-md border bg-field py-1.5 pr-2 pl-3 transition-colors ${
            open ? 'border-accent' : 'border-line hover:border-muted/60'
          }`}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              e.preventDefault();
              input.current?.focus();
            }
          }}
        >
          <Search className="size-4 shrink-0 text-muted" aria-hidden />
          {!pinned &&
            activeFilters.map((f) => (
              <span key={f.key} className="inline-flex items-center gap-1 rounded-chip bg-chip-on py-0.5 pr-1 pl-2.5 font-ui text-[12px] text-chip-text-on">
                {f.label}
                <button
                  type="button"
                  title={`Remove “${f.label}”`}
                  aria-label={`Remove filter ${f.label}`}
                  onClick={f.clear}
                  className="flex size-4 items-center justify-center rounded-full hover:bg-accent/25"
                >
                  <X className="size-3" aria-hidden />
                </button>
              </span>
            ))}
          <input
            ref={input}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onFocus={() => setOpen(true)}
            placeholder={activeFilters.length > 0 && !pinned ? 'Search…' : pinned ? 'Search name or address' : 'Search or filter…'}
            aria-label="Search servers"
            aria-expanded={panelOpen}
            className="min-w-[10rem] flex-1 bg-transparent py-1 text-sm text-ink outline-none placeholder:text-muted/60"
          />
          {!pinned && activeFilters.length > 1 && (
            <button type="button" onClick={onClearAll} title="Remove all filters" className="rounded px-1.5 py-0.5 font-ui text-[11px] text-muted hover:text-ink">
              Clear all
            </button>
          )}
          <kbd className="hidden shrink-0 rounded border border-line px-1.5 py-0.5 font-ui text-[10px] text-muted lg:inline-block" title="Ctrl+K focuses the search">
            Ctrl K
          </kbd>
        </div>
        <button
          type="button"
          onClick={() => {
            onPinnedChange(!pinned);
            setOpen(false);
          }}
          aria-pressed={pinned}
          title={pinned ? 'Unpin filters: show them only when the search is open' : 'Pin filters: always show them under the search'}
          className={`flex h-10 shrink-0 items-center gap-1.5 rounded-md px-3 font-ui text-[12px] transition-colors ${
            pinned ? 'bg-chip-on text-chip-text-on' : 'bg-panel text-muted hover:text-ink'
          }`}
        >
          {pinned ? <PinOff className="size-4" aria-hidden /> : <Pin className="size-4" aria-hidden />}
          {pinned ? 'Unpin filters' : 'Pin filters'}
        </button>
        {actions}
      </div>

      {pinned && <div className="mt-4">{filters}</div>}

      <AnimatePresence>
        {panelOpen && (
          <motion.div
            initial={{ opacity: 0, y: reduceMotion ? 0 : -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduceMotion ? 0 : -6 }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
            className="absolute inset-x-0 top-full z-30 mt-2 rounded-box search-panel border border-box-line bg-panel shadow-search-panel"
            role="dialog"
            aria-label="Filters"
          >
            <div className="max-h-[70vh] overflow-y-auto p-4">
              <PanelHeading>Filters</PanelHeading>
              {filters}

              {jumpBack.length > 0 && (
                <>
                  <PanelHeading className="mt-5">Jump back in</PanelHeading>
                  <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
                    {jumpBack.map((s, i) => (
                      <button
                        key={`${s.kind}-${s.address}`}
                        type="button"
                        data-jump="1"
                        onClick={() => openServer(s)}
                        onMouseEnter={() => setActive(i)}
                        className={`min-w-0 rounded-box p-3 text-left transition-colors ${i === active ? 'bg-chip-on' : 'bg-panel-2 hover:bg-line'}`}
                      >
                        <div className="flex items-center gap-2">
                          <span className={`size-2 shrink-0 rounded-full ${s.online ? 'bg-good' : 'bg-line'}`} aria-hidden />
                          <span className="flex-1 font-ui text-[10px] tracking-wider text-muted uppercase">{s.kind}</span>
                        </div>
                        <div className="mt-2 line-clamp-2 text-sm leading-snug text-ink" title={s.name}>
                          {s.name}
                        </div>
                        <div className="mt-1 truncate font-ui text-[11px] text-muted">{s.detail}</div>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="flex items-center gap-3 border-t border-line px-4 py-2 font-ui text-[11px] text-muted">
              <span className="flex-1">Type to search names and addresses</span>
              <span>↑↓ move · Enter open · Esc close</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function PanelHeading({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <h3 className={`mb-3 font-ui text-[11px] tracking-wider text-muted uppercase ${className}`}>{children}</h3>;
}
