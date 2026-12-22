import { useEffect, useRef } from 'react';
import { t } from '../lib/i18n';
import { Spinner } from './ui';

/** The next rows are drawn while the end of the list is still this far below the visible part. */
const AHEAD_PX = 1500;

/**
 * End of a list that is not fully drawn yet: asks for more rows as it comes near while scrolling.
 * Must be a direct child of the element that scrolls. Usually never seen, only after a jump to the
 * end (scrollbar, End key) for a moment.
 */
export function LoadMore({ limit, onMore }: { limit: number; onMore: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // A new observer per block: it reports at once, so a block that does not fill the view is followed by the next.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && onMore(), {
      root: el.parentElement,
      rootMargin: `0px 0px ${AHEAD_PX}px 0px`,
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [limit, onMore]);
  return (
    <div ref={ref} className="flex items-center justify-center gap-2 p-4 text-sm text-muted">
      <Spinner /> {t('Loading servers…')}
    </div>
  );
}
