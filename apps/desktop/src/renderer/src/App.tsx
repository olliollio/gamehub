import { useEffect, useState } from 'react';
import { Compass, Settings as SettingsIcon } from 'lucide-react';
import { PuzzleUpright } from './components/icons';
import { OPEN_REQUEST_EVENT, type GameId, type GameMeta, type Settings } from '../../shared/ipc';
import { api } from './lib/api';
import { setGameTheme } from './lib/theme';
import { Spinner } from './components/ui';
import { DownloadDock } from './components/DownloadManager';
import { DzsaImport } from './components/DzsaImport';
import { DamagedMods } from './components/DamagedMods';
import { WhatsNew } from './components/WhatsNew';
import { SetupHint } from './components/SetupCheck';
import { UpdateHint, UpdatePrompt } from './components/AppUpdate';
import { SideNav, type NavItem } from './components/SideNav';
import { CompassNeedle } from './components/NavIcons';
import { ThemeWelcome } from './components/ThemePicker';
import { ContextMenuHost } from './components/ContextMenu';
import { GameBar } from './components/GameBar';
import { LanguagePicker } from './components/LanguagePicker';
import { msg, t } from './lib/i18n';
import { BrowsePage, OPEN_SERVER_EVENT, SHOW_FAVORITES_EVENT } from './pages/BrowsePage';
import { SHOW_BROWSE_EVENT } from './lib/server-downloads';
import { RustBrowsePage } from './pages/RustBrowsePage';
import { SevenDaysBrowsePage } from './pages/SevenDaysBrowsePage';
import { ModsPage } from './pages/ModsPage';
import { SettingsPage } from './pages/SettingsPage';

type Page = 'browse' | 'mods' | 'settings';

const NAV: Array<NavItem<Page>> = [
  // Moves when an item becomes active (Olli, 2026-12-03): Browse turns only its needle half a turn
  // clockwise, Mods and Settings turn the whole icon; all with the same timing and the same little bump.
  { id: 'browse', label: msg('Browse'), icon: Compass, animatedIcon: CompassNeedle, pop: { scale: [1, 1.12, 1] } },
  { id: 'mods', label: msg('Mods'), icon: PuzzleUpright, pop: { rotate: [0, 90], scale: [1, 1.12, 1] } },
  { id: 'settings', label: msg('Settings'), icon: SettingsIcon, pop: { rotate: [0, 90], scale: [1, 1.12, 1] } },
];

export function App() {
  const [page, setPage] = useState<Page>('browse');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [games, setGames] = useState<GameMeta[]>([]);
  const [game, setGame] = useState<GameId>('dayz');
  /** Rust's and 7 Days to Die's browsers load once first opened and then stay mounted, like DayZ's (filters, chosen server). */
  const [rustOpened, setRustOpened] = useState(false);
  const [sevenDaysOpened, setSevenDaysOpened] = useState(false);
  useEffect(() => {
    if (game === 'rust') setRustOpened(true);
    if (game === '7dtd') setSevenDaysOpened(true);
  }, [game]);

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

  // A join that waited for its downloads starts: show it, also when the player is on another page now.
  useEffect(() => {
    const show = () => {
      setGame('dayz');
      setPage('browse');
    };
    window.addEventListener(SHOW_BROWSE_EVENT, show);
    return () => window.removeEventListener(SHOW_BROWSE_EVENT, show);
  }, []);

  // A shared server link (gamehub://connect/ip:port) opens that server in Browse: at start, and
  // when a link arrives while GameHub runs. Waits for the settings, so Browse is there to open it.
  const ready = settings !== null;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const take = () =>
      void api.takeOpenRequest().then((address) => {
        if (!live || !address) return;
        setGame('dayz');
        setPage('browse');
        window.dispatchEvent(new CustomEvent(OPEN_SERVER_EVENT, { detail: address }));
      }, () => undefined);
    take();
    window.addEventListener(OPEN_REQUEST_EVENT, take);
    window.addEventListener('focus', take);
    return () => {
      live = false;
      window.removeEventListener(OPEN_REQUEST_EVENT, take);
      window.removeEventListener('focus', take);
    };
  }, [ready]);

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
            <SetupHint compact onOpen={() => setPage('settings')} />
            <UpdateHint compact onOpen={() => setPage('settings')} />
            <DownloadDock compact />
            <LanguagePicker />
          </>
        }
      />
      <div className="flex min-h-0 flex-1">
      {/* Bare icon menu; the names show as tooltips. */}
      <nav className="shrink-0 py-3 pl-3" aria-label={t('Main')}>
        <SideNav
          iconOnly
          items={(game === 'dayz' ? NAV : NAV.filter((n) => n.id === 'browse' || n.id === 'settings')).map((n) => ({ ...n, label: t(n.label) }))}
          active={page}
          onSelect={setPage}
        />
      </nav>
      <div className="min-w-0 flex-1 overflow-hidden">
        {/* Browse stays mounted while other pages are open, so filters, the chosen server and a running mod download are still there on return. */}
        <div className={page === 'browse' && game === 'dayz' ? 'h-full' : 'hidden'}>
          <BrowsePage settings={settings} onSettings={setSettings} />
        </div>
        {rustOpened && (
          <div className={page === 'browse' && game === 'rust' ? 'h-full' : 'hidden'}>
            <RustBrowsePage settings={settings} onSettings={setSettings} />
          </div>
        )}
        {sevenDaysOpened && (
          <div className={page === 'browse' && game === '7dtd' ? 'h-full' : 'hidden'}>
            <SevenDaysBrowsePage settings={settings} onSettings={setSettings} />
          </div>
        )}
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
      <DamagedMods />
      <WhatsNew />
      <UpdatePrompt />
      <ContextMenuHost />
    </div>
  );
}
