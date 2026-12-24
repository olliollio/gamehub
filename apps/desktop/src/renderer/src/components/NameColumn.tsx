import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { t } from '../lib/i18n';
import { gridLevels, nameLayout, setNameWidth, useNameWidth, type NameLayout } from '../lib/name-column';
import { PLAYED_COLUMN } from './LastPlayed';
import { Card } from './ui';

const Layout = createContext<NameLayout | null>(null);

/**
 * The box of a server list whose Name column the user can widen (lib/name-column.ts). It is the
 * size container of the list's columns. With a wider name the container is made narrower than the
 * box, so header and rows switch to a look with fewer columns, exactly as in a narrow window.
 *
 * The width only changes this component and the box's CSS variables; the rows do not render again.
 */
export function ServerListBox({ grid, played, children }: { grid: string; /** The Played tab, with its own column. */ played: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [list, setList] = useState(0);
  const wanted = useNameWidth();
  const levels = useMemo(() => gridLevels(grid), [grid]);

  useLayoutEffect(() => {
    const el = box.current!;
    // 0: the page of another game is open. The last width stays, so nothing jumps on the way back.
    const measure = () => el.clientWidth > 0 && setList(el.clientWidth);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  const layout = useMemo(() => (list > 0 ? nameLayout(levels, list, wanted, played) : null), [levels, list, wanted, played]);
  const sized = layout?.sized;
  return (
    <Layout value={layout}>
      <div ref={box} className="flex min-w-0 flex-1 flex-col">
        <div className="@container flex min-h-0 flex-1 flex-col" style={sized ? { width: sized.container } : undefined}>
          <div
            className="flex min-h-0 flex-1 flex-col"
            data-name-sized={sized ? '' : undefined}
            data-drop={sized?.drop || undefined}
            style={sized ? ({ width: list, '--server-columns': sized.template } as CSSProperties) : undefined}
          >
            <Card className={`flex min-h-0 flex-1 flex-col overflow-hidden rounded-tl-none ${played ? PLAYED_COLUMN : ''}`}>{children}</Card>
          </div>
        </div>
      </div>
    </Layout>
  );
}

/** Header cell of the Name column, with the handle on its right edge. */
export function NameHeader({ children }: { children: ReactNode }) {
  return (
    <span className="relative flex min-w-0 items-center self-stretch">
      <span className="flex min-w-0 gap-4 overflow-hidden">{children}</span>
      <NameHandle />
    </span>
  );
}

/** Drag to widen the Name column, double-click for the default; with the keyboard: arrow keys, Home. */
function NameHandle() {
  const layout = useContext(Layout);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const moved = useRef(false);
  const [dragging, setDragging] = useState(false);
  // A small list already shows only what must stay: nothing to gain.
  if (!layout || layout.max <= layout.auto) return null;
  const { auto, max } = layout;
  const width = layout.sized?.name ?? auto;
  const resize = (px: number, keep: boolean) => setNameWidth(px <= auto ? null : Math.min(px, max), keep);

  function onPointerDown(e: PointerEvent<HTMLElement>) {
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, width };
    moved.current = false;
    setDragging(true);
  }
  function onPointerMove(e: PointerEvent) {
    if (!drag.current || (!moved.current && e.clientX === drag.current.x)) return;
    moved.current = true;
    resize(drag.current.width + e.clientX - drag.current.x, false);
  }
  function end(e: PointerEvent) {
    if (!drag.current) return;
    // A click without a move changes nothing (the stored width may be wider than this list shows).
    if (moved.current) resize(width, true);
    drag.current = null;
    setDragging(false);
  }
  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') resize(width + (e.key === 'ArrowRight' ? 16 : -16), true);
    else if (e.key === 'Home') setNameWidth(null);
    else return;
    e.preventDefault();
  }

  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={t('Width of the name column')}
      aria-valuemin={auto}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      title={t('Drag to widen the name column, double-click to reset it')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onLostPointerCapture={end}
      onDoubleClick={() => setNameWidth(null)}
      onKeyDown={onKeyDown}
      className="group/handle absolute inset-y-0 -right-2 z-10 flex w-3 cursor-col-resize touch-none items-center justify-center outline-none"
    >
      <span
        aria-hidden
        className={`w-0.5 transition-[height,background-color] group-hover/handle:h-full group-hover/handle:bg-accent group-focus-visible/handle:h-full group-focus-visible/handle:bg-accent ${
          dragging ? 'h-full bg-accent' : 'h-4 bg-muted/40'
        }`}
      />
    </span>
  );
}
