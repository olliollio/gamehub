/// <reference types="vite/client" />
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { AnimatePresence, MotionConfig, motion, type Transition } from 'motion/react';
import type { LucideIcon } from 'lucide-react';

/**
 * GameHub's own right-click menu, in the look of the dropdowns.
 *
 * A row calls `showContextMenu(e, items)` from its onContextMenu; one <ContextMenuHost /> in App
 * draws the menu at the pointer. Everywhere else the browser's menu (Reload, Inspect, …) is off in
 * the finished app; text fields and selected text keep it for copy and paste. While developing it
 * stays on, and Shift + right-click on a row opens it instead of GameHub's menu, for Inspect.
 */
export type ContextMenuItem =
  | { label: string; icon?: LucideIcon; onSelect: () => void; danger?: boolean; disabled?: boolean }
  | 'separator';

/** x/y is the pointer; with alignRight, x is the menu's right edge (menus opened from a button). */
type MenuState = { x: number; y: number; items: ContextMenuItem[]; alignRight?: boolean };

const SHOW_EVENT = 'gamehub:context-menu';
const FOLD: Transition = { type: 'spring', stiffness: 520, damping: 34, mass: 0.7 };
const GLIDE: Transition = { type: 'spring', stiffness: 600, damping: 42 };

export function showContextMenu(e: ReactMouseEvent, items: Array<ContextMenuItem | false | null | undefined>) {
  if (import.meta.env.DEV && e.shiftKey) return; // the browser's menu, for Inspect
  e.preventDefault();
  e.stopPropagation();
  const list = items.filter((i): i is ContextMenuItem => !!i);
  if (list.length === 0) return;
  window.dispatchEvent(new CustomEvent<MenuState>(SHOW_EVENT, { detail: { x: e.clientX, y: e.clientY, items: list } }));
}

/** The same menu, opened from a button ("•••"): below it, right edges aligned, above everything. */
export function showMenuBelow(anchor: HTMLElement, items: Array<ContextMenuItem | false | null | undefined>) {
  const list = items.filter((i): i is ContextMenuItem => !!i);
  if (list.length === 0) return;
  const r = anchor.getBoundingClientRect();
  window.dispatchEvent(new CustomEvent<MenuState>(SHOW_EVENT, { detail: { x: r.right, y: r.bottom + 4, items: list, alignRight: true } }));
}

function keepsBrowserMenu(target: EventTarget | null): boolean {
  if (import.meta.env.DEV) return true;
  const el = target instanceof Element ? target : null;
  if (el?.closest('input, textarea, [contenteditable="true"]')) return true;
  return (window.getSelection()?.toString() ?? '') !== '';
}

export function ContextMenuHost() {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [active, setActive] = useState(-1);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const show = (e: Event) => {
      setMenu((e as CustomEvent<MenuState>).detail);
      setPos(null);
      setActive(-1);
    };
    // Right-clicks that no row handled: no browser menu in the finished app.
    const fallback = (e: MouseEvent) => {
      if (!e.defaultPrevented && !keepsBrowserMenu(e.target)) e.preventDefault();
    };
    window.addEventListener(SHOW_EVENT, show);
    window.addEventListener('contextmenu', fallback);
    return () => {
      window.removeEventListener(SHOW_EVENT, show);
      window.removeEventListener('contextmenu', fallback);
    };
  }, []);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const outside = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    window.addEventListener('mousedown', outside, true);
    window.addEventListener('wheel', close, { passive: true });
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('mousedown', outside, true);
      window.removeEventListener('wheel', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  // Keep the menu inside the window: open to the left or upwards near the edges.
  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const { width, height } = ref.current.getBoundingClientRect();
    const pad = 8;
    const x = menu.alignRight
      ? Math.max(pad, menu.x - width)
      : menu.x + width + pad > window.innerWidth
        ? Math.max(pad, menu.x - width)
        : menu.x;
    const y = menu.y + height + pad > window.innerHeight ? Math.max(pad, menu.y - height) : menu.y;
    setPos({ x, y });
    ref.current.focus();
  }, [menu]);

  const items = menu?.items ?? [];
  const usable = items.flatMap((item, i) => (item !== 'separator' && !item.disabled ? [i] : []));

  function pick(item: ContextMenuItem) {
    if (item === 'separator' || item.disabled) return;
    setMenu(null);
    item.onSelect();
  }

  function onKeyDown(e: ReactKeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      setMenu(null);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (usable.length === 0) return;
      const at = usable.indexOf(active);
      const next = e.key === 'ArrowDown' ? (at + 1) % usable.length : (at <= 0 ? usable.length : at) - 1;
      setActive(usable[next] ?? -1);
    } else if (e.key === 'Enter' && items[active]) {
      e.preventDefault();
      pick(items[active]);
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {menu && (
          <motion.div
            key={`${menu.x}:${menu.y}`}
            ref={ref}
            role="menu"
            tabIndex={-1}
            onKeyDown={onKeyDown}
            onContextMenu={(e) => e.preventDefault()}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.1 } }}
            transition={FOLD}
            style={{ left: pos?.x ?? menu.x, top: pos?.y ?? menu.y, visibility: pos ? 'visible' : 'hidden', transformOrigin: 'top left' }}
            className="fixed z-[100] min-w-52 overflow-hidden rounded-dropdown border border-box-line bg-dropdown p-1 shadow-(--shadow-dropdown) outline-none"
          >
            {items.map((item, i) =>
              item === 'separator' ? (
                <div key={`sep${i}`} role="separator" className="mx-2.5 my-1 border-t border-dropdown-line" />
              ) : (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={item.disabled}
                  onMouseMove={() => active !== i && !item.disabled && setActive(i)}
                  onMouseLeave={() => setActive(-1)}
                  onClick={() => pick(item)}
                  className={`relative flex w-full items-center gap-2.5 rounded-dropdown-item px-2.5 py-2 text-left text-sm outline-none disabled:opacity-40 ${
                    item.danger ? 'text-bad' : active === i ? 'text-ink' : 'text-ink/80'
                  }`}
                >
                  {active === i && <motion.span layoutId="context-highlight" transition={GLIDE} className="absolute inset-0 -z-10 rounded-dropdown-item bg-dropdown-highlight" aria-hidden />}
                  {item.icon && <item.icon className={`relative size-4 shrink-0 ${item.danger ? '' : 'text-muted'}`} aria-hidden />}
                  <span className="relative min-w-0 flex-1 truncate">{item.label}</span>
                </button>
              ),
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}
