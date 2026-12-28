import { useState, type CSSProperties, type PointerEvent } from 'react';
import { Play } from 'lucide-react';
import type { GameId, GameMeta, SavedServer, Settings } from '../../../shared/ipc';
import { formatAgo } from '../lib/ago';
import { lastServer, playedTitle } from '../lib/last-played';
import { setStartGame } from '../lib/prefs';
import { useStreamerMode } from '../lib/streamer-mode';
import { ServerAddress, ServerName } from './StreamerMode';
import { msg, t } from '../lib/i18n';
import { BrandLogo } from './BrandLogo';
import { GameLogo, usePlayersOnline } from './GameBar';
import { Checkbox } from './ui';
import './StartScreen.css';

/** SCUM and ARK cannot be told to join from outside: the launch screen then shows what to paste where. */
const JOIN_HINT: Partial<Record<GameId, string>> = {
  scum: msg('Starts SCUM and copies the server name for you to paste into its search.'),
  asa: msg('Starts ARK and copies the console command for you to paste.'),
};

/** Where the pointer is on the card, for the look in StartScreen.css (no re-render while it moves). */
function trackPointer(e: PointerEvent<HTMLElement>) {
  const box = e.currentTarget.getBoundingClientRect();
  const part = (v: number) => Math.min(1, Math.max(0, v)).toFixed(3);
  e.currentTarget.style.setProperty('--px', part((e.clientX - box.left) / box.width));
  e.currentTarget.style.setProperty('--py', part((e.clientY - box.top) / box.height));
}

/** Bottom strip of the pointed-at tile, which grows for it. */
function LastServer({ game, server, onJoin }: { game: GameMeta; server: SavedServer; onJoin: () => void }) {
  const streamer = useStreamerMode();
  const address = `${server.host}:${server.port}`;
  const name = server.name ? streamer.name(server.name) : streamer.address(address);
  const hint = JOIN_HINT[game.id];
  const label = t('Join your last server: {name}', { name });
  return (
    <button
      type="button"
      onClick={onJoin}
      aria-label={label}
      title={[label, server.lastJoined && playedTitle(server.lastJoined), hint && t(hint)].filter(Boolean).join('\n')}
      className="start-last flex items-center gap-2 px-3.5 text-left outline-none"
    >
      <Play className="size-3.5 shrink-0 fill-current" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{server.name ? <ServerName real={server.name} /> : <ServerAddress real={address} />}</span>
      {server.lastJoined ? <span className="shrink-0 font-mono text-[11px] opacity-75">{formatAgo(server.lastJoined)}</span> : null}
    </button>
  );
}

/**
 * Start screen (Olli, 2026-12-18): before the app opens, the player picks the game for this session.
 * Only games Steam has installed on this PC are offered (App.tsx filters `games`). "Remember my choice"
 * opens that game straight away from then on; Settings (Game at start) changes it again.
 * Tiles after Olli's draft (2026-12-23): name and players online; the pointed-at one turns accent and lifts.
 * Pointing at a tile (Olli, 2026-12-28): the accent spreads from the pointer, the tile leans towards it, and it
 * grows a strip at its bottom with the server played last: one click joins it.
 * The logo plays its start animation here; the top bar after it then stands still (GameBar `still`).
 */
export function StartScreen({ games, settings, onPick }: { games: GameMeta[]; settings: Settings; /** `join`: and joins this server. */ onPick: (game: GameId, join?: SavedServer) => void }) {
  const [remember, setRemember] = useState(false);
  const players = usePlayersOnline();

  const pick = (id: GameId, join?: SavedServer) => {
    if (remember) setStartGame(id);
    onPick(id, join);
  };

  return (
    <div className="grunge-dark flex h-full flex-col items-center justify-center gap-12 overflow-y-auto p-8">
      <BrandLogo markHeight={80} capHeight={35} markBox="78px" gap="28px" />
      <div className="flex w-full flex-col items-center gap-8">
        <h1 className="gh-start-in text-center font-display text-2xl font-semibold" style={{ '--i': 0 } as CSSProperties}>
          {t('What do you play today?')}
        </h1>
        {/* Three in a row, four games as two and two. */}
        <div role="group" aria-label={t('Game')} className={`start-cards mt-2 flex w-full flex-wrap justify-center gap-6.5 ${games.length === 4 ? 'max-w-[594px]' : 'max-w-[904px]'}`}>
          {games.map((g, i) => {
            const online = players[g.id];
            // Without its folder DayZ opens Settings first: nothing to join yet.
            const last = g.id === 'dayz' && !settings.dayzPath ? null : lastServer(settings, g.id);
            return (
              // The card stays put and only the body in it lifts and tilts: at its edge the tile would
              // otherwise slip away from under the pointer and flicker.
              <div
                key={g.id}
                onPointerEnter={trackPointer}
                onPointerMove={trackPointer}
                onPointerLeave={trackPointer}
                style={{ '--i': i + 1 } as CSSProperties}
                className={`gh-start-in start-card h-[118px] w-[284px] ${games.length === 4 ? 'max-w-[calc((100%-1.625rem)/2)]' : 'max-w-[calc((100%-3.25rem)/3)]'}`}
              >
                <div className={`start-body cut-tile bg-start-tile text-ink ${last ? 'start-grows' : ''}`}>
                  <span className="start-fill cut-tile" aria-hidden />
                  <button
                    type="button"
                    aria-label={online === undefined ? g.name : `${g.name}, ${t('{n} players online', { n: online })}`}
                    onClick={() => pick(g.id)}
                    className="start-main relative flex h-[118px] w-full flex-col items-center outline-none"
                  >
                      {/* In the middle of the tile until the player count comes in below it. */}
                      <span className={`flex shrink-0 items-center motion-safe:transition-[height] motion-safe:duration-300 ${online === undefined ? 'h-full' : 'h-[88px]'}`}>
                        <GameLogo game={g} big />
                      </span>
                      {online !== undefined && (
                        <span className="start-online font-mono text-sm leading-none font-semibold whitespace-nowrap text-accent">{t('{n} online', { n: online })}</span>
                      )}
                  </button>
                  {last && <LastServer game={g} server={last} onJoin={() => pick(g.id, last)} />}
                </div>
              </div>
            );
          })}
        </div>
        {/* Set 50 px lower without moving the rest (Olli, 2026-12-23); less in a low window, where it would not fit. */}
        <div className="gh-start-in relative top-[clamp(16px,100vh-624px,50px)] flex flex-col items-center gap-1.5" style={{ '--i': games.length + 1 } as CSSProperties}>
          <div className="flex items-center gap-2.5 text-sm text-ink">
            <Checkbox label={t('Remember my choice')} checked={remember} onChange={setRemember} />
            {/* The checkbox is a label of its own; the text toggles it too. */}
            <span className="cursor-pointer select-none" onClick={() => setRemember((r) => !r)} aria-hidden>
              {t('Remember my choice')}
            </span>
          </div>
          <p className="text-center font-ui text-[11px] leading-relaxed text-muted">
            {t('Next time GameHub opens this game right away.')}
            <br />
            {t('You can change it in Settings.')}
          </p>
        </div>
      </div>
    </div>
  );
}
