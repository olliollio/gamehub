import { Users } from 'lucide-react';
import type { FriendsView } from '../../../shared/ipc';
import { t } from '../lib/i18n';
import { useStreamerMode } from '../lib/streamer-mode';
import { Button } from './ui';

/** People icon with a count after the name of a server where Steam friends play; names on hover. */
export function FriendsMark({ names }: { names: string[] }) {
  const streamer = useStreamerMode();
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 font-ui text-[11px] text-accent" title={streamer.on ? streamer.friends(names) : t('Friends here: {names}', { names: names.join(', ') })}>
      <Users className="size-3.5" aria-hidden />
      {names.length}
    </span>
  );
}

/** Top of the Friends tab (every game): the switch to turn friends on, or who plays where the list cannot show. */
export function FriendsNote({ game, view, elsewhere, onEnable }: { game: string; view: FriendsView | null; elsewhere: Array<{ name: string; server: string | null }>; onEnable: () => void }) {
  const streamer = useStreamerMode();
  if (!view) return null;
  if (!view.enabled) {
    return (
      <div className="flex flex-col items-center gap-3 px-5 py-14 text-center">
        <Users className="size-8 text-muted/60" aria-hidden />
        <div className="max-w-md text-ink">{t('See which of your Steam friends play {game}, and join them on their server.', { game })}</div>
        <p className="max-w-md text-sm text-muted">{t('GameHub reads your friends list from Steam on this PC. Nothing is sent to GameHub or anyone else. You can turn it off again in Settings.')}</p>
        <Button variant="primary" onClick={onEnable}>
          {t('Show my friends')}
        </Button>
      </div>
    );
  }
  if (!view.steamReady) return <div className="border-b border-line/60 px-5 py-4 text-sm text-muted">{t('Start Steam to see your friends.')}</div>;
  if (view.playing.length === 0) return <div className="border-b border-line/60 px-5 py-4 text-sm text-muted">{t('None of your Steam friends is playing {game} right now.', { game })}</div>;
  if (elsewhere.length === 0) return null;
  const names = streamer.on
    ? streamer.friends(elsewhere.map((f) => f.name))
    : elsewhere.map((f) => (f.server ? t('{name} ({server}, not in this list)', { name: f.name, server: f.server }) : t('{name} (menu or server unknown)', { name: f.name }))).join(', ');
  return (
    <div className="border-b border-line/60 px-5 py-3 text-sm text-muted">
      {t('Also in {game}: {names}', { game, names })}
    </div>
  );
}
