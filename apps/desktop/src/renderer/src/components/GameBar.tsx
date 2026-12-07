import type { ReactNode } from 'react';
import type { GameId, GameMeta } from '../../../shared/ipc';
import { t } from '../lib/i18n';
import { BrandLogo } from './BrandLogo';

/**
 * Game names in the top bar are set in Oxanium like the GameHub wordmark (Olli, 2026-12-02),
 * not the games' own logos: those are trademarks of their makers.
 */
function GameLogo({ game }: { game: GameMeta }) {
  return <span className="font-brand text-[22px] leading-none font-bold tracking-wider uppercase">{game.name}</span>;
}

/** Top bar: GameHub logo (plays its start animation once) and one logo tile per game; the active game is outlined. */
export function GameBar({ games, value, onChange, right }: { games: GameMeta[]; value: GameId; onChange: (g: GameId) => void; right?: ReactNode }) {
  return (
    <header className="flex shrink-0 items-center gap-8 pt-4 pr-5 pl-3">
      {/* Mark centred over the sidebar icons (pl-3 + the nav-tile width, like the nav in App.tsx); the wordmark
          starts on the line of the main column (the pages' p-5). */}
      <div className="shrink-0">
        <BrandLogo markHeight={50} capHeight={22} markBox="var(--spacing-nav-tile)" gap="calc(var(--spacing) * 5)" />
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
