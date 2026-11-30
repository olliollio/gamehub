import { useEffect, useState } from 'react';
import { Compass, Puzzle, Settings as SettingsIcon, Star } from 'lucide-react';
import type { GameMeta, PingStatus as PingProgress, Settings } from '../../shared/ipc';
import { api } from './lib/api';
import { Spinner } from './components/ui';
import { DownloadDock } from './components/DownloadManager';
import { DzsaImport } from './components/DzsaImport';
import { SetupHint } from './components/SetupCheck';
import { UpdateHint } from './components/AppUpdate';
import { SideNav, type NavItem } from './components/SideNav';
import { ServersPage } from './pages/ServersPage';
import { BrowsePage } from './pages/BrowsePage';
import { ModsPage } from './pages/ModsPage';
import { SettingsPage } from './pages/SettingsPage';

type Page = 'browse' | 'servers' | 'mods' | 'settings';

const NAV: Array<NavItem<Page>> = [
  { id: 'browse', label: 'Browse', icon: Compass, pop: { rotate: [0, -35, 15, 0], scale: [1, 1.12, 1] } },
  { id: 'servers', label: 'My servers', icon: Star, pop: { scale: [1, 1.35, 1], rotate: [0, 18, 0] } },
  { id: 'mods', label: 'Mods', icon: Puzzle, pop: { rotate: [0, -14, 10, 0], y: [0, -2, 0] } },
  { id: 'settings', label: 'Settings', icon: SettingsIcon, pop: { rotate: [0, 90], scale: [1, 1.12, 1] } },
];

export function App() {
  const [page, setPage] = useState<Page>('browse');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [games, setGames] = useState<GameMeta[]>([]);

  useEffect(() => {
    void api.listGames().then(setGames);
  }, []);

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
        <SideNav items={NAV} active={page} onSelect={setPage} />
        <div className="mt-auto px-5 py-4">
          <SetupHint onOpen={() => setPage('settings')} />
          <UpdateHint onOpen={() => setPage('settings')} />
          <DownloadDock />
          <PingStatus />
        </div>
      </nav>
      <div className="min-w-0 flex-1 overflow-hidden">
        {page === 'browse' && <BrowsePage settings={settings} onSettings={setSettings} />}
        {page === 'servers' && <ServersPage settings={settings} onSettings={setSettings} />}
        {page === 'mods' && <ModsPage />}
        {page === 'settings' && <SettingsPage settings={settings} onSettings={setSettings} />}
      </div>
      <DzsaImport onImported={async () => setSettings(await api.getSettings())} onShowServers={() => setPage('servers')} />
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
  if (!snap?.running) return null;
  return (
    <div className="flex items-center gap-2 text-xs text-muted">
      <Spinner />
      {snap.measured < snap.total ? `Measuring ping ${snap.measured}/${snap.total}` : 'Refining ping…'}
    </div>
  );
}
