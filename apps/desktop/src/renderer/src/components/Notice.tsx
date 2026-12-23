import type { ReactNode } from 'react';
import { Sparkles, X } from 'lucide-react';
import { t } from '../lib/i18n';

/**
 * News from GameHub itself, bottom right: an update is ready, or what the new version brought. A head filled with
 * the accent, a soft glow and a short slide-in, so it is noticed at once but covers nothing important (Olli, 2026-12-23).
 */
export function Notice({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div role="status" className="notice fixed right-6 bottom-6 z-40 w-[440px] max-w-[calc(100vw-3rem)]">
      <div className="overflow-hidden cut-tile bg-panel-2">
        <div className="flex items-center gap-3 bg-accent px-5 py-3.5 text-accent-ink">
          <Sparkles className="size-5 shrink-0" aria-hidden />
          <h2 className="min-w-0 flex-1 font-brand text-[17px] leading-tight font-semibold tracking-wide">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close')}
            className="-mr-1.5 flex size-7 shrink-0 items-center justify-center cut-button transition-colors hover:bg-accent-ink/15 focus-visible:ring-2 focus-visible:ring-accent-ink focus-visible:outline-none"
          >
            <X className="size-4" strokeWidth={2.5} aria-hidden />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
