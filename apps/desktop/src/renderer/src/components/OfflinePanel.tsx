import { RefreshCw, WifiOff } from 'lucide-react';
import type { SavedServer } from '../../../shared/ipc';
import { CopyAddress, NoteField } from './ServerPanel';
import { Badge, Button, Card, CloseButton, Notice, Spinner, StarIcon } from './ui';
import { t } from '../lib/i18n';
import { useStreamerMode } from '../lib/streamer-mode';
import { ServerName } from './StreamerMode';

const key = (s: { host: string; port: number }) => `${s.host}:${s.port}`;

/**
 * A saved server that does not answer (restart, wipe, gone): no mods or join button, but the
 * address, the player's note and a way to try again or tidy the lists.
 */
export function OfflinePanel({
  server,
  error,
  busy,
  isFavorite,
  isRecent,
  onRetry,
  onToggleFavorite,
  onRemoveRecent,
  note,
  onSaveNote,
  onClose,
}: {
  server: SavedServer;
  error: string;
  busy: boolean;
  isFavorite: boolean;
  isRecent: boolean;
  onRetry: () => void;
  onToggleFavorite: () => void;
  onRemoveRecent: () => void;
  note: string;
  onSaveNote: (text: string) => void;
  onClose?: () => void;
}) {
  const address = key(server);
  const streamer = useStreamerMode();
  return (
    <Card className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-line p-5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleFavorite}
            title={isFavorite ? t('Remove from favorites') : t('Add to favorites')}
            className={`-ml-1.5 flex h-7 w-7 shrink-0 items-center justify-center cut-button hover:bg-bg/60 ${isFavorite ? 'text-accent' : 'text-muted/40 hover:text-muted'}`}
          >
            <StarIcon />
          </button>
          <h2 className="truncate font-display text-lg font-semibold" title={streamer.name(server.name ?? address)}>
            <ServerName real={server.name ?? address} />
          </h2>
          {onClose && <CloseButton onClick={onClose} className="ml-auto" />}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
          <CopyAddress address={address} />
          <Badge tone="bad">{t('Offline')}</Badge>
        </div>
      </header>
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
        <div className="flex items-start gap-3">
          <WifiOff className="mt-0.5 size-5 shrink-0 text-bad" aria-hidden />
          <div className="space-y-1">
            <p className="text-ink">{t('This server is not answering right now.')}</p>
            <p className="text-sm text-muted">{t('It may be restarting or wiping. Mods and the join button appear as soon as it answers again.')}</p>
          </div>
        </div>
        <Notice tone="bad">{streamer.error(error)}</Notice>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={onRetry} disabled={busy}>
            {busy ? <Spinner /> : <RefreshCw className="size-4" aria-hidden />}
            {t('Try again')}
          </Button>
          {isFavorite && <Button onClick={onToggleFavorite}>{t('Remove from favorites')}</Button>}
          {isRecent && <Button onClick={onRemoveRecent}>{t('Remove from recently played')}</Button>}
        </div>
        {!streamer.on && (
          <div className="mt-auto">
            <NoteField key={address} note={note} onSave={onSaveNote} />
          </div>
        )}
      </div>
    </Card>
  );
}
