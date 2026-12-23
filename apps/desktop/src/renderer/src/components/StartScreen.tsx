import { useState, type CSSProperties } from 'react';
import type { GameId, GameMeta } from '../../../shared/ipc';
import { setStartGame } from '../lib/prefs';
import { t } from '../lib/i18n';
import { BrandLogo } from './BrandLogo';
import { GameLogo, usePlayersOnline } from './GameBar';
import { Checkbox } from './ui';

/**
 * Start screen (Olli, 2026-12-18): before the app opens, the player picks the game for this session.
 * Only games Steam has installed on this PC are offered (App.tsx filters `games`). "Remember my choice"
 * opens that game straight away from then on; Settings (Game at start) changes it again.
 * Tiles after Olli's draft (2026-12-23): name and players online; the pointed-at one turns accent and lifts.
 * The logo plays its start animation here; the top bar after it then stands still (GameBar `still`).
 */
export function StartScreen({ games, onPick }: { games: GameMeta[]; onPick: (game: GameId) => void }) {
  const [remember, setRemember] = useState(false);
  const players = usePlayersOnline();

  const pick = (id: GameId) => {
    if (remember) setStartGame(id);
    onPick(id);
  };

  return (
    <div className="grunge-dark flex h-full flex-col items-center justify-center gap-12 overflow-y-auto p-8">
      <BrandLogo markHeight={80} capHeight={35} markBox="78px" gap="28px" />
      <div className="flex w-full flex-col items-center gap-8">
        <h1 className="gh-start-in text-center font-display text-2xl font-semibold" style={{ '--i': 0 } as CSSProperties}>
          {t('What do you play today?')}
        </h1>
        {/* Three in a row, four games as two and two. */}
        <div role="group" aria-label={t('Game')} className={`mt-2 flex w-full flex-wrap justify-center gap-6.5 ${games.length === 4 ? 'max-w-[594px]' : 'max-w-[904px]'}`}>
          {games.map((g, i) => {
            const online = players[g.id];
            return (
              // The button itself stays put and only the tile in it lifts: at its lower edge the tile would
              // otherwise slip away from under the pointer and flicker.
              <button
                key={g.id}
                type="button"
                aria-label={online === undefined ? g.name : `${g.name}, ${t('{n} players online', { n: online })}`}
                onClick={() => pick(g.id)}
                style={{ '--i': i + 1 } as CSSProperties}
                className={`gh-start-in group h-[118px] w-[284px] outline-none ${games.length === 4 ? 'max-w-[calc((100%-1.625rem)/2)]' : 'max-w-[calc((100%-3.25rem)/3)]'}`}
              >
                <span className="flex size-full flex-col items-center rounded-lg bg-start-tile text-ink transition-[background-color,color,box-shadow,translate] duration-200 ease-out group-hover:bg-accent group-hover:text-accent-ink group-hover:shadow-(--shadow-start-tile) group-focus-visible:bg-accent group-focus-visible:text-accent-ink group-focus-visible:shadow-(--shadow-start-tile) motion-safe:group-hover:-translate-y-3.5 motion-safe:group-focus-visible:-translate-y-3.5">
                  {/* In the middle of the tile until the player count comes in below it. */}
                  <span className={`flex shrink-0 items-center motion-safe:transition-[height] motion-safe:duration-300 ${online === undefined ? 'h-full' : 'h-[88px]'}`}>
                    <GameLogo game={g} big />
                  </span>
                  {online !== undefined && (
                    <span className="font-mono text-sm leading-none font-semibold whitespace-nowrap text-accent transition-colors duration-200 group-hover:text-accent-ink/75 group-focus-visible:text-accent-ink/75">
                      {t('{n} online', { n: online })}
                    </span>
                  )}
                </span>
              </button>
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
