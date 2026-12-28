import { useRef, type MouseEvent, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useSpring, type SpringOptions } from 'motion/react';

/** Same spring as the gliding highlight in the side navigation. */
const GLIDE: SpringOptions = { stiffness: 380, damping: 30, mass: 1 };

/**
 * One hover background for a whole list that glides from row to row, like the side navigation.
 * Put `ref` and `handlers` on a `relative` element around the rows, render `highlight` as its first
 * child, and give each row `data-glide` and `relative` (so the row paints above the highlight).
 *
 * Runs outside React: the pointer only moves motion values, which move the highlight with a GPU
 * transform. No re-render of the list on hover, so it stays smooth with hundreds of rows.
 */
export function useHoverGlide<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const reduceMotion = useReducedMotion();
  const y = useSpring(0, GLIDE);
  const height = useSpring(0, GLIDE);
  const opacity = useMotionValue(0);
  const on = useRef(false);
  const last = useRef<{ top: number; height: number } | null>(null);
  const highlight = useRef<ReactNode>(null);

  function onMouseOver(e: MouseEvent) {
    const root = ref.current;
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-glide]');
    if (!root || !row || !root.contains(row) || row.getAttribute('data-glide') === 'off') return;
    const r = row.getBoundingClientRect();
    const c = root.getBoundingClientRect();
    const top = r.top - c.top + root.scrollTop;
    if (on.current && last.current?.top === top && last.current.height === r.height) return;
    last.current = { top, height: r.height };
    // Just entered the list: appear on the row at once instead of sliding in from far away.
    if (!on.current || reduceMotion) {
      y.jump(top);
      height.jump(r.height);
    } else {
      y.set(top);
      height.set(r.height);
    }
    if (!on.current) {
      on.current = true;
      animate(opacity, 1, { duration: 0.12 });
    }
  }

  function onMouseLeave() {
    on.current = false;
    animate(opacity, 0, { duration: 0.12 });
  }

  highlight.current ??= (
    // Cut off at the list's own size: after the list got shorter (another tab, a search), the faded-out
    // highlight still sits where the last row was and would keep the list scrolled down into nothing.
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <motion.div className="absolute inset-x-0 top-0 bg-row-hover will-change-transform" style={{ y, height, opacity }} />
    </div>
  );

  return { ref, handlers: { onMouseOver, onMouseLeave }, highlight: highlight.current };
}
