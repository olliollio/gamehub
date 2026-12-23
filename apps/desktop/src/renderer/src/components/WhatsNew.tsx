import { useEffect, useState } from 'react';
import type { WhatsNew as Notes } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Notice } from './Notice';
import { Button } from './ui';
import { t } from '../lib/i18n';

/** "What's new" once after GameHub updated itself: the release notes of the new version. */
export function WhatsNew() {
  const [notes, setNotes] = useState<Notes | null>(null);

  useEffect(() => {
    void api.takeWhatsNew().then(setNotes, () => undefined);
  }, []);

  if (!notes) return null;
  const close = () => setNotes(null);
  return (
    <Notice title={t("What's new in GameHub {version}", { version: notes.version })} onClose={close}>
      <div className="max-h-72 space-y-2 overflow-y-auto text-[13px] leading-relaxed text-ink">
        {notes.notes
          .split('\n')
          .filter((line) => line.trim())
          .map((line, i) =>
            /^[-*] /.test(line) ? (
              <div key={i} className="flex gap-2.5">
                <span className="mt-[0.5em] size-1.5 shrink-0 bg-accent" aria-hidden />
                <p className="min-w-0">{line.slice(2)}</p>
              </div>
            ) : (
              <p key={i}>{line}</p>
            ),
          )}
      </div>
      <div className="mt-5">
        <Button variant="primary" onClick={close}>
          {t('Got it')}
        </Button>
      </div>
    </Notice>
  );
}
