import { useRef, useState, type MouseEvent } from 'react';
import { motion, useReducedMotion, type Transition } from 'motion/react';

/** Same spring as the gliding highlight in the side navigation. */
const GLIDE: Transition = { type: 'spring', stiffness: 380, damping: 30, mass: 1 };
const JUMP: Transition = { duration: 0 };

interface Glide {
  top: number;
  height: number;
  /** True while the pointer is over the list. */
  on: boolean;
  /** The pointer just entered the list: appear on the row at once instead of sliding in from far away. */
  jump: boolean;
}

/**
 * One hover background for a whole list that glides from row to row, like the side navigation.
 * Put `ref` and `handlers` on a `relative` element around the rows, render `highlight` as its first
 * child, and give each row `data-glide` and `relative` (so the row paints above the highlight).
 */
export function useHoverGlide<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [glide, setGlide] = useState<Glide | null>(null);

  function onMouseOver(e: MouseEvent) {
    const root = ref.current;
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-glide]');
    if (!root || !row || !root.contains(row) || row.getAttribute('data-glide') === 'off') return;
    const r = row.getBoundingClientRect();
    const c = root.getBoundingClientRect();
    const top = r.top - c.top + root.scrollTop;
    setGlide((g) => (g?.on && g.top === top && g.height === r.height ? g : { top, height: r.height, on: true, jump: !g?.on }));
  }

  function onMouseLeave() {
    setGlide((g) => g && { ...g, on: false });
  }

  return { ref, handlers: { onMouseOver, onMouseLeave }, highlight: <Highlight glide={glide} /> };
}

function Highlight({ glide }: { glide: Glide | null }) {
  const reduceMotion = useReducedMotion();
  if (!glide) return null;
  const move = reduceMotion || glide.jump ? JUMP : GLIDE;
  return (
    <motion.div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 bg-row-hover"
      initial={{ top: glide.top, height: glide.height, opacity: 0 }}
      animate={{ top: glide.top, height: glide.height, opacity: glide.on ? 1 : 0 }}
      transition={{ top: move, height: move, opacity: { duration: 0.12 } }}
    />
  );
}
