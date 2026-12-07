import { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { WhatsNew as Notes } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Button } from './ui';
import { t } from '../lib/i18n';

/** "What's new" once after GameHub updated itself: the release notes of the new version. */
export function WhatsNew() {
  const [notes, setNotes] = useState<Notes | null>(null);

  useEffect(() => {
    void api.takeWhatsNew().then(setNotes, () => undefined);
  }, []);

  if (!notes) return null;
  return (
    <div role="status" className="fixed right-5 bottom-5 z-40 w-[380px] rounded-box border border-box-line bg-panel p-4 shadow-2xl">
      <div className="flex items-start gap-3">
        <Sparkles className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">{t("What's new in GameHub {version}", { version: notes.version })}</div>
          <p className="mt-1.5 max-h-56 overflow-y-auto text-xs leading-relaxed whitespace-pre-line text-muted">{notes.notes}</p>
          <div className="mt-3">
            <Button onClick={() => setNotes(null)}>{t('Got it')}</Button>
          </div>
        </div>
        <button type="button" onClick={() => setNotes(null)} aria-label={t('Close')} className="text-muted hover:text-ink">
          <X className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
