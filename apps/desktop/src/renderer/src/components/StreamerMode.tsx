import { EyeOff } from 'lucide-react';
import { t } from '../lib/i18n';
import { standIn, useStreamerMode } from '../lib/streamer-mode';

/**
 * Top bar, only while streamer mode is on. A click opens its switch in Settings instead of turning it
 * off: a stray click must not show everything on the stream.
 */
export function StreamerHint({ onOpen }: { onOpen: () => void }) {
  if (!useStreamerMode().on) return null;
  const label = t('Streamer mode is on. Click to open its switch in Settings.');
  return (
    <button type="button" onClick={onOpen} title={label} aria-label={label} className="flex size-10 items-center justify-center cut-button bg-chip-on text-chip-text-on transition-colors hover:bg-panel-2">
      <EyeOff className="size-4" aria-hidden />
    </button>
  );
}

/** A server's name on the page. In streamer mode a blur over made-up text; the real name is nowhere in the page. */
export function ServerName({ real }: { real: string }) {
  if (!useStreamerMode().on) return real;
  return (
    <>
      <span className="streamer-blur" aria-hidden>
        {standIn(real)}
      </span>
      <span className="sr-only">{t('Hidden server')}</span>
    </>
  );
}

/** `host:port` on the page, as ServerName. The digits under the blur are the same for every server, from the range reserved for examples: nobody's address. */
export function ServerAddress({ real }: { real: string }) {
  if (!useStreamerMode().on) return real;
  return (
    <span className="streamer-blur" aria-hidden>
      203.0.113.186:2302
    </span>
  );
}

/** In the server details, in place of what streamer mode leaves out. */
export function StreamerNote() {
  return (
    <p className="flex items-start gap-2 border-t border-line px-5 py-4 text-xs text-muted">
      <EyeOff className="mt-px size-3.5 shrink-0" aria-hidden />
      {t('Streamer mode hides everything here that gives the server away, such as its description, mod names and your note.')}
    </p>
  );
}
