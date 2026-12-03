import { useEffect, useState } from 'react';
import { Compass, Settings as SettingsIcon } from 'lucide-react';
import { PuzzleUpright } from './components/icons';
import type { GameId, GameMeta, PingStatus as PingProgress, Settings } from '../../shared/ipc';
import { api } from './lib/api';
import { setGameTheme } from './lib/theme';
import { Spinner } from './components/ui';
import { DownloadDock } from './components/DownloadManager';
import { DzsaImport } from './components/DzsaImport';
import { SetupHint } from './components/SetupCheck';
import { UpdateHint } from './components/AppUpdate';
import { SideNav, type NavItem } from './components/SideNav';
import { CompassNeedle } from './components/NavIcons';
import { ThemeWelcome } from './components/ThemePicker';
import { GameBar } from './components/GameBar';
import { BrowsePage, SHOW_FAVORITES_EVENT } from './pages/BrowsePage';
import { RustBrowsePage } from './pages/RustBrowsePage';
import { ModsPage } from './pages/ModsPage';
import { SettingsPage } from './pages/SettingsPage';

type Page = 'browse' | 'mods' | 'settings';

const NAV: Array<NavItem<Page>> = [
  // Moves when an item becomes active (Olli, 2026-12-03): Browse turns only its needle a quarter turn
  // clockwise, Mods and Settings turn the whole icon; all with the same timing and the same little bump.
  { id: 'browse', label: 'Browse', icon: Compass, animatedIcon: CompassNeedle, pop: { scale: [1, 1.12, 1] } },
  { id: 'mods', label: 'Mods', icon: PuzzleUpright, pop: { rotate: [0, 90], scale: [1, 1.12, 1] } },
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
    <div className="flex h-full flex-col">
      <GameBar
        games={games}
        value={game}
        onChange={(g) => {
          setGame(g);
          setPage('browse');
        }}
        right={
          <>
            <PingStatus />
            <SetupHint compact onOpen={() => setPage('settings')} />
            <UpdateHint compact onOpen={() => setPage('settings')} />
            <DownloadDock compact />
          </>
        }
      />
      <div className="flex min-h-0 flex-1">
      {/* Bare icon menu; the names show as tooltips. */}
      <nav className="shrink-0 py-3 pl-3" aria-label="Main">
        <SideNav iconOnly items={game === 'dayz' ? NAV : NAV.filter((n) => n.id === 'browse' || n.id === 'settings')} active={page} onSelect={setPage} />
      </nav>
      <div className="min-w-0 flex-1 overflow-hidden">
        {/* Browse stays mounted while other pages are open, so filters, the chosen server and a running mod download are still there on return. */}
        <div className={page === 'browse' && game === 'dayz' ? 'h-full' : 'hidden'}>
          <BrowsePage settings={settings} onSettings={setSettings} />
        </div>
        {page === 'browse' && game === 'rust' && <RustBrowsePage />}
        {page === 'mods' && game === 'dayz' && <ModsPage />}
        {page === 'settings' && <SettingsPage settings={settings} onSettings={setSettings} onOpenMods={() => setPage('mods')} />}
      </div>
      </div>
      <DzsaImport onImported={async () => setSettings(await api.getSettings())} onShowServers={() => {
          setPage('browse');
          window.dispatchEvent(new Event(SHOW_FAVORITES_EVENT));
        }} />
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
    <div className="w-24 px-1 py-2" title={label} role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-0.5 overflow-hidden rounded-full bg-line/60">
        <div className="h-full rounded-full bg-muted/50 transition-[width] duration-700" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
