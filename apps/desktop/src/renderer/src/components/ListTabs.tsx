import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type ListTab<T extends string> = {
  id: T;
  label: string;
  /** Small number after the label, in the data font. Left out: no number. */
  count?: number;
  /** 'warn': the number turns orange while it is above 0 (e.g. "Needs attention"). */
  countTone?: 'warn';
  title?: string;
};

/**
 * Tabs that sit right on top of a list box (Browse: All servers · Favorites …, Mods: All mods ·
 * Needs attention …). The active tab merges into the box below and has an accent line on top.
 * Give the box `rounded-tl-none` while the first tab is active, so the corner closes up.
 *
 * Narrow window: the tabs get a bit smaller, and if they still don't fit they scroll sideways
 * (mouse wheel works too); the edge that hides tabs fades out.
 */
export function ListTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className = '',
}: {
  tabs: ListTab<T>[];
  value: T;
  onChange: (v: T) => void;
  /** Read out by screen readers for the whole row. */
  label: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  function measure() {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }

  useLayoutEffect(measure);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The chosen tab is always fully visible, also when it is chosen from elsewhere.
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [value]);

  const start = edges.left ? 'transparent, black 2.5rem' : 'black';
  const end = edges.right ? 'black calc(100% - 2.5rem), transparent' : 'black';
  const mask = edges.left || edges.right ? `linear-gradient(to right, ${start}, ${end})` : undefined;

  return (
    <div
      ref={ref}
      role="tablist"
      aria-label={label}
      onScroll={measure}
      onWheel={(e) => {
        const el = ref.current;
        if (!el || el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
        el.scrollLeft += e.deltaY;
      }}
      style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
      className={`flex min-w-0 items-end gap-1.5 overflow-x-auto [scrollbar-width:none] ${className}`}
    >
      {tabs.map((tab) => {
        const active = value === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            title={tab.title}
            onClick={() => onChange(tab.id)}
            className={`shrink-0 whitespace-nowrap rounded-t-box px-3.5 py-2 font-brand text-[13px] font-semibold tracking-wider uppercase transition-colors xl:px-5 xl:py-2.5 xl:text-[15px] ${
              active ? 'bg-panel text-ink shadow-[inset_0_2px_0_var(--color-accent)]' : 'bg-panel/40 text-muted hover:bg-panel/70 hover:text-ink'
            }`}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span className={`ml-2 font-ui text-xs font-normal ${tab.countTone === 'warn' && tab.count > 0 ? 'text-warn' : 'text-muted/70'}`}>{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
