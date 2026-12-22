import { useState, type CSSProperties } from 'react';
import type { GameId, GameMeta } from '../../../shared/ipc';
import { setStartGame } from '../lib/prefs';
import { t } from '../lib/i18n';
import { BrandLogo } from './BrandLogo';
import { GameLogo } from './GameBar';
import { Checkbox } from './ui';

/**
 * Start screen (Olli, 2026-12-18): before the app opens, the player picks the game for this session.
 * Only games Steam has installed on this PC are offered (App.tsx filters `games`). "Remember my choice"
 * opens that game straight away from then on; Settings (Game at start) changes it again.
 * The logo plays its start animation here; the top bar after it then stands still (GameBar `still`).
 */
export function StartScreen({ games, onPick }: { games: GameMeta[]; onPick: (game: GameId) => void }) {
  const [remember, setRemember] = useState(false);

  const pick = (id: GameId) => {
    if (remember) setStartGame(id);
    onPick(id);
  };

  return (
    <div className="grunge-dark flex h-full flex-col items-center justify-center gap-12 overflow-y-auto p-8">
      <BrandLogo markHeight={64} capHeight={28} markBox="64px" gap="calc(var(--spacing) * 5)" />
      <div className="flex flex-col items-center gap-8">
        <h1 className="gh-start-in text-center font-display text-2xl font-semibold" style={{ '--i': 0 } as CSSProperties}>
          {t('Which game do you play today?')}
        </h1>
        <div role="group" aria-label={t('Game')} className="flex flex-wrap justify-center gap-4">
          {games.map((g, i) => (
            <button
              key={g.id}
              type="button"
              aria-label={g.name}
              onClick={() => pick(g.id)}
              style={{ '--i': i + 1 } as CSSProperties}
              className="gh-start-in flex h-32 w-60 items-center justify-center rounded-box bg-start-tile px-6 text-ink transition-[background-color,box-shadow] outline-none hover:bg-start-tile-hover hover:shadow-[inset_0_0_0_1.5px_var(--color-accent)] focus-visible:shadow-[inset_0_0_0_1.5px_var(--color-accent)]"
            >
              <GameLogo game={g} big />
            </button>
          ))}
        </div>
        <div className="gh-start-in flex flex-col items-center gap-1.5" style={{ '--i': games.length + 1 } as CSSProperties}>
          <div className="flex items-center gap-2.5 text-sm text-ink">
            <Checkbox label={t('Remember my choice')} checked={remember} onChange={setRemember} />
            {/* The checkbox is a label of its own; the text toggles it too. */}
            <span className="cursor-pointer select-none" onClick={() => setRemember((r) => !r)} aria-hidden>
              {t('Remember my choice')}
            </span>
          </div>
          <p className="font-ui text-[11px] text-muted">{t('Next time GameHub opens this game right away. You can change it in Settings.')}</p>
        </div>
      </div>
    </div>
  );
}
