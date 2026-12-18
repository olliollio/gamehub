import type { CSSProperties, ReactNode } from 'react';
import { GAME_IDS, GAMES } from '@gamehub/games';
import type { GameId, GameMeta } from '../../../shared/ipc';
import { t } from '../lib/i18n';
import { BrandLogo } from './BrandLogo';

/**
 * Game names in the top bar are set in Oxanium like the GameHub wordmark (Olli, 2026-12-02),
 * not the games' own logos: those are trademarks of their makers.
 */
export function GameLogo({ game, big = false }: { game: GameMeta; big?: boolean }) {
  // text-box trims the line to cap height and baseline, so the capitals sit in the optical middle of the tile
  // (Olli, 2026-12-07). WebView2 is current Chromium (text-box since 133); older engines ignore it.
  // `big`: the larger tiles of the start screen (StartScreen.tsx).
  const lines = TWO_LINES[game.id];
  if (lines) {
    return (
      <span className={`flex flex-col items-center font-brand leading-none font-bold tracking-wider uppercase ${big ? 'gap-2.5 text-[28px]' : 'gap-1.5 text-[18px]'}`}>
        {lines.map((l) => (
          <span key={l} className="[text-box:trim-both_cap_alphabetic]">
            {l}
          </span>
        ))}
      </span>
    );
  }
  return <span className={`font-brand leading-none font-bold tracking-wider uppercase [text-box:trim-both_cap_alphabetic] ${big ? 'text-[36px]' : 'text-[22px]'}`}>{game.name}</span>;
}

/** Long names set on two smaller lines, so the tile stays about as wide as the others (Olli, 2026-12-18). */
const TWO_LINES: Partial<Record<GameId, [string, string]>> = { '7dtd': ['7 Days', 'to Die'] };

/**
 * Top bar: GameHub logo (plays its start animation once) and one logo tile per game; the active game is outlined.
 * Games GameHub knows but this build does not offer yet (`games` from the backend) show greyed out, "Coming soon".
 * The tiles fade in one after another once the logo animation is done (gh-tile-in in BrandLogo.css).
 * `still`: the start screen already played the logo animation, so logo and tiles stand at once.
 */
export function GameBar({ games, value, onChange, right, still = false }: { games: GameMeta[]; value: GameId; onChange: (g: GameId) => void; right?: ReactNode; still?: boolean }) {
  return (
    <header className={`flex shrink-0 items-center gap-8 pt-4 pr-5 pl-3 ${still ? 'gh-still' : ''}`}>
      {/* Mark centred over the sidebar icons (pl-3 + the nav-tile width, like the nav in App.tsx); the wordmark
          starts on the line of the main column (the pages' p-5). */}
      <div className="shrink-0">
        <BrandLogo markHeight={50} capHeight={22} markBox="var(--spacing-nav-tile)" gap="calc(var(--spacing) * 5)" />
      </div>
      <div role="tablist" aria-label={t('Game')} className="flex items-center gap-3">
        {GAME_IDS.map((id, i) => {
          const g = games.find((x) => x.id === id);
          if (!g) {
            const name = GAMES[id].name;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={false}
                aria-disabled="true"
                aria-label={`${name}, ${t('Coming soon')}`}
                title={t('Coming soon')}
                style={{ '--i': i } as CSSProperties}
                className="gh-tile-in flex h-14 min-w-24 items-center justify-center rounded-box bg-panel px-5 text-muted opacity-45 outline-none"
              >
                <GameLogo game={GAMES[id]} />
              </button>
            );
          }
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
              style={{ '--i': i } as CSSProperties}
              className={`gh-tile-in flex h-14 min-w-24 items-center justify-center rounded-box px-5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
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
