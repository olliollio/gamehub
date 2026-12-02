import { useEffect, useState } from 'react';
import { Compass, Settings as SettingsIcon, Star } from 'lucide-react';
import { PuzzleTilted } from './components/icons';
import type { GameId, GameMeta, PingStatus as PingProgress, Settings } from '../../shared/ipc';
import { api } from './lib/api';
import { setGameTheme } from './lib/theme';
import { Spinner } from './components/ui';
import { DownloadDock } from './components/DownloadManager';
import { DzsaImport } from './components/DzsaImport';
import { SetupHint } from './components/SetupCheck';
import { UpdateHint } from './components/AppUpdate';
import { SideNav, type NavItem } from './components/SideNav';
import { ThemeWelcome } from './components/ThemePicker';
import { ServersPage } from './pages/ServersPage';
import { BrowsePage } from './pages/BrowsePage';
import { RustBrowsePage } from './pages/RustBrowsePage';
import { ModsPage } from './pages/ModsPage';
import { SettingsPage } from './pages/SettingsPage';

type Page = 'browse' | 'servers' | 'mods' | 'settings';

const NAV: Array<NavItem<Page>> = [
  { id: 'browse', label: 'Browse', icon: Compass, pop: { rotate: [0, -35, 15, 0], scale: [1, 1.12, 1] } },
  { id: 'servers', label: 'My servers', icon: Star, pop: { scale: [1, 1.35, 1], rotate: [0, 18, 0] } },
  { id: 'mods', label: 'Mods', icon: PuzzleTilted, pop: { rotate: [0, -14, 10, 0], y: [0, -2, 0] } },
  { id: 'settings', label: 'Settings', icon: SettingsIcon, pop: { rotate: [0, 90], scale: [1, 1.12, 1] } },
];

export function App() {
  const [page, setPage] = useState<Page>('browse');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [games, setGames] = useState<GameMeta[]>([]);
  const [game, setGame] = useState<GameId>('dayz');

  useEffect(() => {
    void api.listGames().then(setGames);
  }, []);

  // Game theme follows the selected game (accent, fonts, effects); dark/light is separate (lib/theme.ts).
  useEffect(() => setGameTheme(game), [game]);

  useEffect(() => {
    void api.getSettings().then((s) => {
      setSettings(s);
      if (!s.dayzPath) setPage('settings');
    });
  }, []);

  if (!settings) {
    return (
      <div className="flex h-full items-center justify-center text-muted">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="flex h-full">
      <nav className="flex w-52 shrink-0 flex-col border-r border-box-line bg-panel">
        <div className="px-5 py-5">
          <div className="font-display text-xl font-bold tracking-wide">
            GAME<span className="text-accent">HUB</span>
          </div>
          <div className="text-xs text-muted">{games.length === 1 ? `${games[0]!.name} launcher` : 'Game launcher'}</div>
        </div>
        {games.length > 1 && <GameSwitch games={games} value={game} onChange={(g) => { setGame(g); setPage('browse'); }} />}
        <SideNav items={game === 'dayz' ? NAV : NAV.filter((n) => n.id === 'browse' || n.id === 'settings')} active={page} onSelect={setPage} />
        <div className="mt-auto px-5 py-4">
          <SetupHint onOpen={() => setPage('settings')} />
          <UpdateHint onOpen={() => setPage('settings')} />
          <DownloadDock />
          <PingStatus />
        </div>
      </nav>
      <div className="min-w-0 flex-1 overflow-hidden">
        {/* Browse stays mounted while other pages are open, so filters, the chosen server and a running mod download are still there on return. */}
        <div className={page === 'browse' && game === 'dayz' ? 'h-full' : 'hidden'}>
          <BrowsePage settings={settings} onSettings={setSettings} />
        </div>
        {page === 'browse' && game === 'rust' && <RustBrowsePage />}
        {page === 'servers' && game === 'dayz' && <ServersPage settings={settings} onSettings={setSettings} />}
        {page === 'mods' && game === 'dayz' && <ModsPage />}
        {page === 'settings' && <SettingsPage settings={settings} onSettings={setSettings} onOpenMods={() => setPage('mods')} />}
      </div>
      <DzsaImport onImported={async () => setSettings(await api.getSettings())} onShowServers={() => setPage('servers')} />
      {/* After DzsaImport so it lies on top: the look is asked first, the DZSA import right after. */}
      <ThemeWelcome />
    </div>
  );
}

/** Quiet background-task note at the bottom of the sidebar. */
function PingStatus() {
  const [snap, setSnap] = useState<PingProgress | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const next = await api.getPingStatus();
      if (alive) setSnap(next);
    };
    void tick();
    const timer = setInterval(tick, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  // Only a thin line while the first pass runs; the numbers sit in the tooltip. The later "refining" pass shows nothing.
  if (!snap?.running || !snap.total || snap.measured >= snap.total) return null;
  const pct = Math.round((snap.measured / snap.total) * 100);
  const label = `Measuring ping ${snap.measured}/${snap.total}`;
  return (
    <div className="px-1 py-1" title={label} role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-0.5 overflow-hidden rounded-full bg-line/60">
        <div className="h-full rounded-full bg-muted/50 transition-[width] duration-700" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Picks the game the browser shows; only there when more than one game is switched on. */
function GameSwitch({ games, value, onChange }: { games: GameMeta[]; value: GameId; onChange: (g: GameId) => void }) {
  return (
    <div className="mx-3 mb-4 flex rounded-md bg-bg/60 p-1" role="tablist" aria-label="Game">
      {games.map((g) => (
        <button
          key={g.id}
          type="button"
          role="tab"
          aria-selected={g.id === value}
          onClick={() => onChange(g.id)}
          className={`flex-1 rounded px-2 py-1.5 font-ui text-xs transition-colors ${g.id === value ? 'bg-panel-2 text-ink' : 'text-muted hover:text-ink'}`}
        >
          {g.name}
        </button>
      ))}
    </div>
  );
}
