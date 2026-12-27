import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Pin, PinOff, Search, X } from 'lucide-react';
import { CloseButton } from './ui';
import { t } from '../lib/i18n';
import { DOTS, useStreamerMode } from '../lib/streamer-mode';

/** A filter that is switched on, shown as a removable chip in the search bar. */
export interface ActiveFilter {
  key: string;
  label: string;
  clear: () => void;
}

/**
 * Search bar of the Browse page. Normally only the bar is visible; focusing it (or Ctrl+K) opens a
 * panel with all filters right under it. The panel pushes the server list down instead of covering
 * it, so the results of each filter stay in view while trying filters. It stays open until its close
 * button or Esc. Filters that are on stay visible as chips in the bar. "Pin filters" shows the
 * filters permanently under the bar instead.
 */
export function SearchBar({
  value,
  onChange,
  activeFilters,
  onClearAll,
  filters,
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
  pinned: boolean;
  onPinnedChange: (pinned: boolean) => void;
  /** Buttons at the right end of the bar (e.g. reload). */
  actions?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  const streamer = useStreamerMode();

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

  function close() {
    setOpen(false);
    input.current?.blur();
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    // Esc inside an open dropdown only closes that dropdown (it marks the event as handled).
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    // First Esc clears the text, the next one closes the panel.
    if (value && e.target === input.current) onChange('');
    else close();
  }

  const panelOpen = open && !pinned;

  return (
    <div onKeyDown={onKeyDown}>
      {/* The buttons stretch to the field's height. */}
      <div className="flex items-stretch gap-3">
        <div
          className={`flex min-h-14 min-w-0 flex-1 cursor-text flex-wrap items-center gap-2 cut-box border bg-field py-2 pr-3 pl-4 transition-colors ${
            panelOpen ? 'border-accent' : 'border-line hover:border-muted/60'
          }`}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              e.preventDefault();
              input.current?.focus();
            }
          }}
        >
          <Search className="size-5 shrink-0 text-muted" aria-hidden />
          {!pinned &&
            activeFilters.map((f) => (
              <span key={f.key} className="inline-flex items-center gap-1 rounded-chip bg-chip-on py-0.5 pr-1 pl-2.5 font-ui text-[12px] text-chip-text-on">
                {f.label}
                <button
                  type="button"
                  title={t('Remove “{filter}”', { filter: f.label })}
                  aria-label={t('Remove filter {filter}', { filter: f.label })}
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
            onKeyDown={(e) => e.key === 'Enter' && input.current?.blur()}
            placeholder={activeFilters.length > 0 && !pinned ? t('Search…') : pinned ? t('Search name or address') : t('Search or filter…')}
            aria-label={t('Search servers')}
            aria-expanded={panelOpen}
            autoComplete="off"
            // Dots only once something is typed: the placeholder stays readable.
            className={`min-w-[10rem] flex-1 bg-transparent py-1 text-base text-ink outline-none placeholder:text-muted/70 ${streamer.on && value ? DOTS : ''}`}
          />
          {!pinned && activeFilters.length > 1 && (
            <button type="button" onClick={onClearAll} title={t('Remove all filters')} className="rounded px-1.5 py-0.5 font-ui text-[11px] text-muted hover:text-ink">
              {t('Clear all')}
            </button>
          )}
          <kbd className="hidden shrink-0 rounded border border-line px-1.5 py-0.5 font-ui text-[10px] text-muted lg:inline-block" title={t('Ctrl+K focuses the search')}>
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
          title={pinned ? t('Unpin filters: show them only when the search is open') : t('Pin filters: always show them under the search')}
          className={`flex shrink-0 items-center gap-1.5 cut-box px-4 font-ui text-[12px] transition-colors ${
            pinned ? 'bg-chip-on text-chip-text-on' : 'bg-panel text-muted hover:text-ink'
          }`}
        >
          {pinned ? <PinOff className="size-4" aria-hidden /> : <Pin className="size-4" aria-hidden />}
          {pinned ? t('Unpin filters') : t('Pin filters')}
        </button>
        {actions}
      </div>

      {pinned && <div className="mt-4">{filters}</div>}

      {/* Takes up space in the page (it folds open), so the server list below moves down instead of being covered. */}
      <AnimatePresence initial={false}>
        {panelOpen && (
          <motion.div
            key="panel"
            initial={{ height: 0, opacity: 0, overflow: 'hidden' }}
            animate={{ height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }}
            exit={{ height: 0, opacity: 0, overflow: 'hidden' }}
            transition={{ duration: reduceMotion ? 0 : 0.18, ease: 'easeOut' }}
            role="region"
            aria-label={t('Filters')}
          >
            <div className="on-panel relative mt-2 cut-box border border-box-line bg-panel p-4">
              <CloseButton onClick={close} title={t('Close filters (Esc)')} size="sm" className="absolute top-3 right-3 z-10" />
              {filters}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
