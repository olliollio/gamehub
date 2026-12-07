import type { ReactNode } from 'react';
import type { GameId, GameMeta } from '../../../shared/ipc';
import { t } from '../lib/i18n';

/**
 * Game names in the top bar are set in Oxanium like the GameHub wordmark (Olli, 2026-12-02),
 * not the games' own logos: those are trademarks of their makers.
 */
function GameLogo({ game }: { game: GameMeta }) {
  return <span className="font-brand text-[22px] leading-none font-bold tracking-wider uppercase">{game.name}</span>;
}

/** Top bar: GameHub wordmark and one logo tile per game; the active game is outlined. */
export function GameBar({ games, value, onChange, right }: { games: GameMeta[]; value: GameId; onChange: (g: GameId) => void; right?: ReactNode }) {
  return (
    <header className="flex shrink-0 items-center gap-8 px-5 pt-4">
      <div className="shrink-0 font-brand text-[34px] leading-none font-bold tracking-wide whitespace-nowrap">
        GAME<span className="text-accent">HUB</span>
      </div>
      <div role="tablist" aria-label={t('Game')} className="flex items-center gap-3">
        {games.map((g) => {
          const active = g.id === value;
          return (
            <button
              key={g.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={g.name}
              title={g.name}
              onClick={() => onChange(g.id)}
              className={`flex h-14 min-w-24 items-center justify-center rounded-box px-5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
                active ? 'bg-panel-2 text-ink shadow-[inset_0_0_0_1.5px_var(--color-accent)]' : 'bg-panel text-muted hover:bg-panel-2 hover:text-ink'
              }`}
            >
              <GameLogo game={g} />
            </button>
          );
        })}
      </div>
      {right && <div className="ml-auto flex items-center gap-3">{right}</div>}
    </header>
  );
}
