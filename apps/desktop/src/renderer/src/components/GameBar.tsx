import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ChevronDown } from 'lucide-react';
import { GAME_IDS, GAMES } from '@gamehub/games';
import type { GameId, GameMeta } from '../../../shared/ipc';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { BrandLogo } from './BrandLogo';
import { DropdownItem, DropdownPanel, listKeys, useDropdown } from './Dropdown';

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
      <span className={`flex flex-col items-center font-brand gap-1.5 leading-none font-bold uppercase ${big ? 'text-[36px]' : 'text-[18px] tracking-wider'}`}>
        {lines.map((l) => (
          <span key={l} className="[text-box:trim-both_cap_alphabetic]">
            {l}
          </span>
        ))}
      </span>
    );
  }
  return <span className={`font-brand leading-none font-bold uppercase [text-box:trim-both_cap_alphabetic] ${big ? 'text-[40px]' : 'text-[22px] tracking-wider'}`}>{game.name}</span>;
}

/** Long names set on two smaller lines, so the tile stays about as wide as the others (Olli, 2026-12-18). */
const TWO_LINES: Partial<Record<GameId, [string, string]>> = { '7dtd': ['7 Days', 'to Die'], pz: ['Project', 'Zomboid'], asa: ['ARK', 'Ascended'] };

/** How often the player counts under the game names are fetched again (LauncherDB counts every few minutes). */
const PLAYERS_EVERY_MS = 5 * 60_000;

/**
 * Players online per game for the tiles, here and on the start screen. Fetched when they appear and every few minutes while the
 * window is visible; an empty answer (offline, a game running) keeps the last numbers.
 */
export function usePlayersOnline(): Partial<Record<GameId, number>> {
  const [players, setPlayers] = useState<Partial<Record<GameId, number>>>({});
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.hidden) return;
      void api.getPlayersOnline().then(
        (p) => {
          if (alive && Object.keys(p).length > 0) setPlayers(p);
        },
        () => undefined,
      );
    };
    load();
    const timer = window.setInterval(load, PLAYERS_EVERY_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, []);
  return players;
}


/** "3,447 online" under a game name, in the data font, always on one line; the dot says players are on. */
function PlayersLine({ n, active }: { n: number; active: boolean }) {
  return (
    <span className={`flex items-center gap-1.5 font-mono text-[11px] font-medium tracking-[0.02em] whitespace-nowrap normal-case ${active ? 'text-accent-ink/75' : 'text-muted'}`}>
      <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${active ? 'bg-accent-ink' : 'bg-good'}`} />
      <span className="[text-box:trim-both_cap_alphabetic]">{t('{n} online', { n })}</span>
    </span>
  );
}

/** The name as the tiles show it, on one line ("7 Days to Die", "ARK Ascended"): for the game menu. */
function shortName(game: GameMeta): string {
  return TWO_LINES[game.id]?.join(' ') ?? game.name;
}

/** Fill, glow and hover of a game tile; the chosen game is filled with the accent (Olli, 2026-12-18, variant B). */
function tileLook(active: boolean): string {
  return `flex h-[68px] shrink-0 items-center justify-center rounded-box px-5 transition-[background-color,color,box-shadow,translate] duration-200 outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-bg ${
    active
      ? 'bg-accent text-accent-ink shadow-(--shadow-tile-glow)'
      : 'bg-panel text-tile-text hover:bg-panel-2 hover:text-ink hover:shadow-(--shadow-tile-lift) motion-safe:hover:-translate-y-0.5'
  }`;
}

/** The start animation lets the tiles in 3 s after the bar appears (gh-tile-in in BrandLogo.css). */
const INTRO_MS = 3000;

/**
 * Top bar: GameHub logo (plays its start animation once) and the games. The active game's tile is
 * filled with the accent and glows; the others lift a little when pointed at (Olli, 2026-12-18, variant B).
 * Under each name: players online right now (LauncherDB stats).
 * When the tiles no longer fit next to the logo and the icons on the right (from about 1440 px window width,
 * more or less with hints showing), the bar shows only the chosen game, which opens a menu of all games
 * (Olli, 2026-12-21). Measured, not a fixed width: language, hints and player counts change what fits.
 * Games GameHub knows but this build does not offer yet (`games` from the backend) show greyed out, "Coming soon".
 * The tiles fade in one after another once the logo animation is done (gh-tile-in in BrandLogo.css).
 * `still`: the start screen already played the logo animation, so logo and tiles stand at once.
 */
export function GameBar({ games, value, onChange, right, still = false }: { games: GameMeta[]; value: GameId; onChange: (g: GameId) => void; right?: ReactNode; still?: boolean }) {
  const players = usePlayersOnline();
  const space = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  /** Width the tiles took when last shown, so the bar knows when they fit again. */
  const needed = useRef(0);
  const shownAt = useRef(performance.now());
  const [menu, setMenu] = useState(false);
  /** Delay of the fade-in for what is shown now: the rest of the start animation, or none after a switch. */
  const [delay, setDelay] = useState(INTRO_MS);

  useLayoutEffect(() => {
    const box = space.current;
    if (!box) return;
    const check = () => {
      if (row.current) needed.current = row.current.offsetWidth;
      const tooNarrow = needed.current > box.clientWidth;
      if (tooNarrow !== menu) {
        setDelay(Math.max(0, INTRO_MS - (performance.now() - shownAt.current)));
        setMenu(tooNarrow);
      }
    };
    check();
    const watch = new ResizeObserver(check);
    watch.observe(box);
    if (row.current) watch.observe(row.current);
    return () => watch.disconnect();
  }, [menu]);

  // After the start animation, tiles coming back after a switch fade in quickly one after another.
  const fade = (i: number): CSSProperties => ({ '--i': i, animationDelay: `calc(${delay}ms + ${i} * ${delay > 0 ? 150 : 50}ms)` }) as CSSProperties;

  return (
    <header className={`flex shrink-0 items-center gap-8 pt-7 pr-5 pb-4 pl-3 ${still ? 'gh-still' : ''}`}>
      {/* Mark centred over the sidebar icons (pl-3 + the nav-tile width, like the nav in App.tsx); the wordmark
          starts on the line of the main column (the pages' p-5). */}
      <div className="shrink-0">
        <BrandLogo markHeight={50} capHeight={22} markBox="var(--spacing-nav-tile)" gap="calc(var(--spacing) * 5)" />
      </div>
      <div ref={space} className="min-w-0 flex-1">
        {menu ? (
          <GameMenu games={games} value={value} onChange={onChange} players={players} style={fade(0)} />
        ) : (
          <div ref={row} role="tablist" aria-label={t('Game')} className="flex w-max items-center gap-3">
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
                    style={fade(i)}
                    className="gh-tile-in flex h-[68px] min-w-28 shrink-0 items-center justify-center rounded-box bg-panel px-5 text-muted opacity-45 outline-none"
                  >
                    <GameLogo game={GAMES[id]} />
                  </button>
                );
              }
              const active = g.id === value;
              const online = players[g.id];
              return (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={online === undefined ? g.name : `${g.name}, ${t('{n} players online', { n: online })}`}
                  title={g.name}
                  onClick={() => onChange(g.id)}
                  style={fade(i)}
                  className={`gh-tile-in min-w-28 flex-col gap-[9px] ${tileLook(active)}`}
                >
                  {/* As tall as a name on two lines, so the player counts of all tiles sit on one line (Olli, 2026-12-23). */}
                  <span className={`flex items-center ${online === undefined ? '' : 'h-[31px]'}`}>
                    <GameLogo game={g} />
                  </span>
                  {online !== undefined && <PlayersLine n={online} active={active} />}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {right && <div className="flex shrink-0 items-center gap-3">{right}</div>}
    </header>
  );
}

/**
 * Narrow window: the chosen game's tile with an arrow; it opens the list of all games with their players
 * online. Arrow keys, Enter and Escape work like in every dropdown of the app.
 */
function GameMenu({
  games,
  value,
  onChange,
  players,
  style,
}: {
  games: GameMeta[];
  value: GameId;
  onChange: (g: GameId) => void;
  players: Partial<Record<GameId, number>>;
  style: CSSProperties;
}) {
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useDropdown(root);
  const offered = GAME_IDS.filter((id) => games.some((g) => g.id === id));
  const current = Math.max(0, offered.indexOf(value));
  const [active, setActive] = useState(current);
  const game = games.find((g) => g.id === value) ?? GAMES[value];
  const online = players[value];

  useEffect(() => {
    if (!open) return;
    setActive(current);
    list.current?.focus();
    // Only when it opens: start on the chosen game.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pick = (id: GameId) => {
    setOpen(false);
    if (id !== value) onChange(id);
  };

  return (
    <div ref={root} className="gh-tile-in relative w-max" style={style}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        aria-label={online === undefined ? `${t('Game')}: ${game.name}` : `${t('Game')}: ${game.name}, ${t('{n} players online', { n: online })}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`min-w-44 gap-5 ${tileLook(true)}`}
      >
        <span className="flex flex-1 flex-col items-center gap-[9px]">
          <GameLogo game={game} />
          {online !== undefined && <PlayersLine n={online} active />}
        </span>
        <motion.span className="flex text-accent-ink/75" animate={{ rotate: open ? 180 : 0 }} transition={{ type: 'spring', stiffness: 600, damping: 42 }}>
          <ChevronDown className="size-5" strokeWidth={2.25} aria-hidden />
        </motion.span>
      </button>
      <DropdownPanel
        open={open}
        className="w-80"
        onKeyDown={(e) => listKeys(e, offered.length, setActive, () => offered[active] && pick(offered[active]!), () => setOpen(false))}
      >
        <ul ref={list} tabIndex={-1} role="listbox" aria-label={t('Game')} className="p-1.5 outline-none" onMouseLeave={() => setActive(-1)}>
          {offered.map((id, i) => {
            const g = games.find((x) => x.id === id)!;
            const n = players[id];
            return (
              <DropdownItem
                key={id}
                label={<span className="font-brand text-[15px] font-bold tracking-wider uppercase">{shortName(g)}</span>}
                meta={
                  n === undefined ? undefined : (
                    <span className="flex items-center gap-1.5 font-mono">
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-good" />
                      {t('{n} online', { n })}
                    </span>
                  )
                }
                selected={id === value}
                active={i === active}
                onPoint={() => setActive(i)}
                onSelect={() => pick(id)}
              />
            );
          })}
          {GAME_IDS.filter((id) => !offered.includes(id)).map((id) => (
            <li key={id} aria-disabled="true" className="flex items-center gap-2.5 px-2.5 py-2 text-sm text-muted opacity-60">
              <span className="min-w-0 flex-1 truncate font-brand text-[15px] font-bold tracking-wider uppercase">{shortName(GAMES[id])}</span>
              <span className="shrink-0 pl-3 text-xs">{t('Coming soon')}</span>
            </li>
          ))}
        </ul>
      </DropdownPanel>
    </div>
  );
}
