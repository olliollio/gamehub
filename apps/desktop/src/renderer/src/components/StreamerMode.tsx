import { EyeOff } from 'lucide-react';
import { t } from '../lib/i18n';
import { useStreamerMode } from '../lib/streamer-mode';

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

/** In the server details, in place of what streamer mode leaves out. */
export function StreamerNote() {
  return (
    <p className="flex items-start gap-2 border-t border-line px-5 py-4 text-xs text-muted">
      <EyeOff className="mt-px size-3.5 shrink-0" aria-hidden />
      {t('Streamer mode hides everything here that gives the server away, such as its description, mod names and your note.')}
    </p>
  );
}
