import { startTransition, useCallback, useEffect, useRef, useState, type DependencyList } from 'react';

/** Rows drawn at first and added each time the end of the list comes near. */
const PAGE = 150;

/**
 * How many rows of a long server list are drawn. `LoadMore` at the end of the list asks for the
 * next block while the user scrolls. A change in `resetOn` (search, filters, tab, sort) means
 * another list: back to the first block and to the top.
 */
export function useRowLimit(resetOn: DependencyList) {
  const [limit, setLimit] = useState(PAGE);
  /** The element that scrolls the list. */
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setLimit(PAGE);
    if (scroller.current) scroller.current.scrollTop = 0;
  }, resetOn); // eslint-disable-line react-hooks/exhaustive-deps -- the caller names what resets it
  // Low priority, so drawing the new rows does not hold up the scrolling.
  const showMore = useCallback(() => startTransition(() => setLimit((l) => l + PAGE)), []);
  return { limit, showMore, scroller };
}

/** The last two blocks drawn: where the user is, so these servers are measured first (the backend takes 300). */
export function latestRows<T>(rows: T[], limit: number): T[] {
  return rows.slice(Math.max(0, Math.min(limit, rows.length) - 2 * PAGE), limit);
}
