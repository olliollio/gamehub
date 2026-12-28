import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Compass, Earth, Settings as SettingsIcon } from 'lucide-react';
import { PuzzleUpright } from './components/icons';
import { OPEN_REQUEST_EVENT, type GameId, type GameMeta, type Settings } from '../../shared/ipc';
import { api } from './lib/api';
import { setGameTheme } from './lib/theme';
import { Spinner } from './components/ui';
import { DownloadDock } from './components/DownloadManager';
import { DzsaImport } from './components/DzsaImport';
import { DamagedMods } from './components/DamagedMods';
import { WipeAlerts } from './components/WipeAlerts';
import { SlotAlerts } from './components/SlotAlerts';
import { WhatsNew } from './components/WhatsNew';
import { SetupHint } from './components/SetupCheck';
import { StreamerHint } from './components/StreamerMode';
import { UpdateHint, UpdatePrompt } from './components/AppUpdate';
import { SideNav, type NavItem } from './components/SideNav';
import { CompassNeedle } from './components/NavIcons';
import { ThemeWelcome } from './components/ThemePicker';
import { ContextMenuHost } from './components/ContextMenu';
import { LaunchScreen } from './components/LaunchScreen';
import { GameBar } from './components/GameBar';
import { LanguagePicker } from './components/LanguagePicker';
import { StartScreen } from './components/StartScreen';
import { getStartGame } from './lib/prefs';
import { setStreamerMode } from './lib/streamer-mode';
import { msg, t } from './lib/i18n';
import { BrowsePage, SHOW_FAVORITES_EVENT } from './pages/BrowsePage';
import { SHOW_BROWSE_EVENT, requestOpenServer } from './lib/server-downloads';
import { RustBrowsePage } from './pages/RustBrowsePage';
import { SevenDaysBrowsePage } from './pages/SevenDaysBrowsePage';
import { ScumBrowsePage } from './pages/ScumBrowsePage';
import { PzBrowsePage } from './pages/PzBrowsePage';
import { ArkBrowsePage } from './pages/ArkBrowsePage';
import { ModsPage } from './pages/ModsPage';
import { SevenDaysWorldsPage } from './pages/SevenDaysWorldsPage';
import { SettingsPage, type SettingsTab } from './pages/SettingsPage';

type Page = 'browse' | 'mods' | 'worlds' | 'settings';

/**
 * Game of this session, once picked. Kept outside the component: a language change remounts App,
 * and the start screen must not ask again then.
 */
let sessionGame: GameId | null = null;
/** The start screen was shown this session (the top bar then skips its logo animation). */
let askedThisSession = false;

/** The game to open with: picked this session, else the saved start game; null = ask (start screen). */
const decidedGame = (): GameId | null => sessionGame ?? getStartGame();

const NAV: Array<NavItem<Page>> = [
  // Moves when an item becomes active (Olli, 2026-12-03): Browse turns only its needle half a turn
  // clockwise, Mods and Settings turn the whole icon; all with the same timing and the same little bump.
  { id: 'browse', label: msg('Browse'), icon: Compass, animatedIcon: CompassNeedle, pop: { scale: [1, 1.12, 1] } },
  { id: 'mods', label: msg('Mods'), icon: PuzzleUpright, pop: { rotate: [0, 90], scale: [1, 1.12, 1] } },
  // 7 Days to Die: worlds it downloaded from servers (pages/SevenDaysWorldsPage.tsx).
  { id: 'worlds', label: msg('Worlds'), icon: Earth, pop: { rotate: [0, 90], scale: [1, 1.12, 1] } },
  { id: 'settings', label: msg('Settings'), icon: SettingsIcon, pop: { rotate: [0, 90], scale: [1, 1.12, 1] } },
];

export function App() {
  const [page, setPage] = useState<Page>('browse');
  /** Tab Settings shows: General when opened from the menu, else the tab that fixes a problem. */
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const openSettings = (tab: SettingsTab) => {
    setSettingsTab(tab);
    setPage('settings');
  };
  const [settings, setSettingsState] = useState<Settings | null>(null);
  /** Streamer mode first: nothing may be drawn with the names still showing. */
  const setSettings = useCallback((s: Settings) => {
    setStreamerMode(s.streamerMode);
    setSettingsState(s);
  }, []);
  const [games, setGames] = useState<GameMeta[]>([]);
  const [game, setGameState] = useState<GameId | null>(decidedGame);
  /** Games Steam has installed on this PC (start screen); null while loading, empty = unknown. */
  const [installed, setInstalled] = useState<GameId[] | null>(null);
  const setGame = (g: GameId) => {
    sessionGame = g;
    setGameState(g);
  };
  /**
   * Each game's browser loads once its game is first picked and then stays mounted (filters, chosen
   * server, running downloads). DayZ too: someone who plays only Rust gets no DayZ list, ping sweep
   * or mod reads in the background.
   */
  const [dayzOpened, setDayzOpened] = useState(false);
  const [rustOpened, setRustOpened] = useState(false);
  const [sevenDaysOpened, setSevenDaysOpened] = useState(false);
  const [scumOpened, setScumOpened] = useState(false);
  const [pzOpened, setPzOpened] = useState(false);
  const [arkOpened, setArkOpened] = useState(false);
  useEffect(() => {
    if (game === 'dayz') setDayzOpened(true);
    if (game === 'rust') setRustOpened(true);
    if (game === '7dtd') setSevenDaysOpened(true);
    if (game === 'scum') setScumOpened(true);
    if (game === 'pz') setPzOpened(true);
    if (game === 'asa') setArkOpened(true);
  }, [game]);

  useEffect(() => {
    void api.listGames().then(setGames);
    void api.installedGames().then(setInstalled, () => setInstalled([]));
  }, []);

  // The accent colour follows the selected game; in Settings the open tab, so a change there shows at once.
  // Before the paint, so a game with its own colour never flashes in the general one.
  const inSettings = page === 'settings' && game !== null;
  const general = inSettings && settingsTab === 'general';
  const colorsOf = inSettings && settingsTab !== 'general' ? settingsTab : game;
  useLayoutEffect(() => setGameTheme(colorsOf, general), [colorsOf, general]);

  useEffect(() => {
    void api.getSettings().then((s) => {
      setSettings(s);
      // Without a DayZ folder, DayZ opens on Settings (folders). Picked on the start screen: see its onPick below.
      if (!s.dayzPath && decidedGame() === 'dayz') openSettings('dayz');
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

  // A shared server link (gamehub://connect/[game/]ip:port) opens that server in its game's Browse: at start, and
  // when a link arrives while GameHub runs. Waits for the settings, so Browse is there to open it.
  const ready = settings !== null;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const take = () =>
      void api.takeOpenRequest().then((request) => {
        if (!live || !request) return;
        setGame(request.game);
        setPage('browse');
        requestOpenServer(request.address, request.game, request.join, true);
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

  // Start screen: only games installed here (all when Steam could not tell, or none of ours is installed).
  const installedHere = games.filter((g) => installed?.includes(g.id));
  const offered = installedHere.length > 0 ? installedHere : games;
  // Only one game installed: nothing to ask, open it (not remembered, so a second game shows the screen again).
  const onlyOne = game === null && installed !== null && installedHere.length === 1 ? (installedHere[0]?.id ?? null) : null;
  useEffect(() => {
    if (onlyOne) setGame(onlyOne);
  }, [onlyOne]);

  if (!settings || (game === null && (games.length === 0 || installed === null || onlyOne))) {
    return (
      <div className="flex h-full items-center justify-center text-muted">
        <Spinner />
      </div>
    );
  }

  if (game === null) {
    askedThisSession = true;
    return (
      <div className="h-full">
        <StartScreen
          games={offered}
          settings={settings}
          onPick={(g, join) => {
            setGame(g);
            if (g === 'dayz' && !settings.dayzPath) openSettings('dayz');
            else setPage('browse');
            // Its last server: the game's Browse opens it and joins, with all checks of the Join button.
            if (join) requestOpenServer(`${join.host}:${join.port}`, g, true, true, join.queryPort);
          }}
        />
        <ThemeWelcome />
        <UpdatePrompt />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <GameBar
        still={askedThisSession}
        games={games}
        value={game}
        onChange={(g) => {
          setGame(g);
          setPage('browse');
        }}
        right={
          <>
            <StreamerHint onOpen={() => openSettings('general')} />
            <SetupHint compact game={game} onOpen={(tab) => openSettings(tab)} />
            <UpdateHint compact onOpen={() => openSettings('general')} />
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
          items={NAV.filter((n) => n.id === 'browse' || n.id === 'settings' || (n.id === 'mods' && game === 'dayz') || (n.id === 'worlds' && game === '7dtd')).map((n) => ({ ...n, label: t(n.label) }))}
          active={page}
          onSelect={(p) => (p === 'settings' ? openSettings('general') : setPage(p))}
        />
      </nav>
      <div className="min-w-0 flex-1 overflow-hidden">
        {/* Browse stays mounted while other pages are open, so filters, the chosen server and a running mod download are still there on return. */}
        {dayzOpened && (
          <div className={page === 'browse' && game === 'dayz' ? 'h-full' : 'hidden'}>
            <BrowsePage settings={settings} onSettings={setSettings} active={page === 'browse' && game === 'dayz'} />
          </div>
        )}
        {rustOpened && (
          <div className={page === 'browse' && game === 'rust' ? 'h-full' : 'hidden'}>
            <RustBrowsePage settings={settings} onSettings={setSettings} active={page === 'browse' && game === 'rust'} />
          </div>
        )}
        {sevenDaysOpened && (
          <div className={page === 'browse' && game === '7dtd' ? 'h-full' : 'hidden'}>
            <SevenDaysBrowsePage settings={settings} onSettings={setSettings} active={page === 'browse' && game === '7dtd'} />
          </div>
        )}
        {scumOpened && (
          <div className={page === 'browse' && game === 'scum' ? 'h-full' : 'hidden'}>
            <ScumBrowsePage settings={settings} onSettings={setSettings} active={page === 'browse' && game === 'scum'} />
          </div>
        )}
        {pzOpened && (
          <div className={page === 'browse' && game === 'pz' ? 'h-full' : 'hidden'}>
            <PzBrowsePage settings={settings} onSettings={setSettings} active={page === 'browse' && game === 'pz'} />
          </div>
        )}
        {arkOpened && (
          <div className={page === 'browse' && game === 'asa' ? 'h-full' : 'hidden'}>
            <ArkBrowsePage settings={settings} onSettings={setSettings} active={page === 'browse' && game === 'asa'} />
          </div>
        )}
        {page === 'mods' && game === 'dayz' && <ModsPage />}
        {page === 'worlds' && game === '7dtd' && <SevenDaysWorldsPage settings={settings} />}
        {page === 'settings' && (
          <SettingsPage settings={settings} onSettings={setSettings} tab={settingsTab} onTab={setSettingsTab} onOpenMods={() => setPage('mods')} />
        )}
      </div>
      </div>
      {game === 'dayz' && <DzsaImport onImported={async () => setSettings(await api.getSettings())} onShowServers={() => {
          setPage('browse');
          window.dispatchEvent(new Event(SHOW_FAVORITES_EVENT));
        }} />}
      {/* After DzsaImport so it lies on top: the look is asked first, the DZSA import right after. */}
      <ThemeWelcome />
      <DamagedMods />
      <WipeAlerts />
      <SlotAlerts />
      <WhatsNew />
      <UpdatePrompt />
      <ContextMenuHost />
      <LaunchScreen />
    </div>
  );
}
