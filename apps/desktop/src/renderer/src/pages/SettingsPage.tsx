import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { EnvironmentStatus, GameId, Settings, SettingsPatch } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Badge, Button, Card, Input, SwitchRow } from '../components/ui';
import { ProfileField } from '../components/ProfileField';
import { ThemePicker } from '../components/ThemePicker';
import { AccentCard, GameAccentCard } from '../components/AccentPicker';
import { SetupCheck } from '../components/SetupCheck';
import { UpdateCard } from '../components/AppUpdate';
import { DzsaImportButton } from '../components/DzsaImport';
import { ListTabs, type ListTab } from '../components/ListTabs';
import {
  WORLDS_KEEP_DAY_CHOICES,
  getPinFilters,
  getScanLan,
  getStartGame,
  getWorldsKeepDays,
  setPinFilters,
  setScanLan,
  setStartGame,
  setWorldsKeepDays,
} from '../lib/prefs';
import { Dropdown } from '../components/Dropdown';
import { GAME_IDS, GAMES } from '@gamehub/games';
import { requestCheckAllMods } from '../lib/mod-format';
import { FileSearch, FolderOpen, Gauge } from 'lucide-react';
import { t } from '../lib/i18n';

/**
 * Settings tabs (Olli, 2026-12-18): "General" for what all games share, then one tab per game.
 * The page opens on General (Olli, 2026-12-23); a hint opens the tab that solves its problem.
 */
export type SettingsTab = 'general' | GameId;

type Props = {
  settings: Settings;
  onSettings: (s: Settings) => void;
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
  onOpenMods?: () => void;
};

export function SettingsPage({ settings, onSettings, tab, onTab, onOpenMods }: Props) {
  const [env, setEnv] = useState<EnvironmentStatus | null>(null);

  const refreshEnv = useCallback(() => api.getEnvironment().then(setEnv), []);
  useEffect(() => {
    void refreshEnv();
  }, [refreshEnv, settings.steamPath, settings.dayzPath]);

  // "Steam client: not running" switches to "connected" by itself once Steam has started.
  const steamReady = env?.steamApiReady ?? true;
  useEffect(() => {
    if (steamReady) return;
    const timer = setInterval(() => void api.getEnvironment().then(setEnv), 5_000);
    return () => clearInterval(timer);
  }, [steamReady]);

  const gameIds = useOfferedGames();
  const tabs: ListTab<SettingsTab>[] = [{ id: 'general', label: t('General') }, ...gameIds.map((id) => ({ id, label: GAMES[id].name }))];
  const shared = { settings, onSettings, env, refreshEnv };

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-[66rem] p-5">
        <h1 className="text-lg font-semibold">{t('Settings')}</h1>
        <ListTabs className="mt-4" tabs={tabs} value={tab} onChange={onTab} label={t('Settings')} />
        {/* The first card has no cut corner at the top left, the tabs sit on it (as on Browse). */}
        <div key={tab} className="space-y-5 [&>*:first-child]:rounded-tl-none">
          {tab === 'general' && <GeneralTab {...shared} />}
          {tab === 'dayz' && <DayzTab {...shared} onOpenMods={onOpenMods} />}
          {(tab === 'rust' || tab === '7dtd' || tab === 'scum' || tab === 'pz' || tab === 'asa') && <OtherGameTab {...shared} game={tab} />}
        </div>
      </div>
    </div>
  );
}

/** Games this build offers (a game still in the works shows only in development builds). */
function useOfferedGames(): GameId[] {
  const [ids, setIds] = useState<GameId[]>(() => [...GAME_IDS]);
  useEffect(() => {
    void api.listGames().then((games) => setIds(games.map((g) => g.id)), () => undefined);
  }, []);
  return ids;
}

type TabProps = { settings: Settings; onSettings: (s: Settings) => void; env: EnvironmentStatus | null; refreshEnv: () => Promise<void> };

function GeneralTab({ settings, onSettings, env }: TabProps) {
  const [pinFilters, setPinFiltersState] = useState(getPinFilters);
  const [startGame, setStartGameState] = useState<string>(() => getStartGame() ?? 'ask');
  const gameIds = useOfferedGames();

  return (
    <>
      <Card className="space-y-4 p-5">
        <div>
          <h2 className="text-sm font-semibold">{t('Theme')}</h2>
          <p className="mt-1 text-xs text-muted">{t('System follows Windows, e.g. light during the day and dark in the evening.')}</p>
        </div>
        <ThemePicker />
      </Card>

      <AccentCard />

      <Card className="p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{t('Game at start')}</h2>
            <p className="mt-1 text-xs text-muted">{t('The game GameHub opens with. "Ask every time" shows the game choice at every start.')}</p>
          </div>
          <Dropdown
            label={t('Game at start')}
            className="w-48"
            align="right"
            value={startGame}
            onChange={(v) => {
              setStartGame(v === 'ask' ? null : (GAME_IDS.find((id) => id === v) ?? null));
              setStartGameState(v);
            }}
            options={[{ value: 'ask', label: t('Ask every time') }, ...gameIds.map((id) => ({ value: id, label: GAMES[id].name }))]}
          />
        </div>
      </Card>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">Steam</h2>
        <PathRow label={t('Folder')} value={settings.steamPath} ok={env?.steamFound} onPick={async () => {
          const dir = await api.pickFolder(t('Select your Steam folder'));
          if (dir) onSettings(await api.updateSettings({ steamPath: dir }));
        }} />
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={async () => onSettings(await api.detectPaths())}>{t('Detect automatically')}</Button>
          <Button title={t("Opens Steam's download settings. The limit there counts for everything Steam downloads.")} onClick={() => void api.openSteamDownloadSettings()}>
            <Gauge className="size-4" aria-hidden />
            {t('Limit speed in Steam')}
          </Button>
          <SteamClientState env={env} />
        </div>
      </Card>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">{t('Servers')}</h2>
        <SwitchRow
          label={t('Streamer mode')}
          hint={t('For streams and recordings: hides server names, IP addresses, your notes and the names of your Steam friends, also in Windows notices. Search still finds servers; what you type shows as dots.')}
          checked={settings.streamerMode}
          onChange={async (on) => onSettings(await api.updateSettings({ streamerMode: on }))}
        />
        <SwitchRow
          label={t('Always show filters')}
          hint={t('Shows all filters under the search on Browse. Off: only the search bar; the filters open when you click into it (or press Ctrl+K).')}
          checked={pinFilters}
          onChange={(on) => {
            setPinFilters(on);
            setPinFiltersState(on);
          }}
        />
        <SwitchRow
          label={t('Show Steam friends')}
          hint={t('Shows which of your Steam friends play DayZ, Rust or 7 Days to Die and on which server (Browse → Friends, and a mark in the list). GameHub reads this from Steam on your PC; nothing is sent anywhere.')}
          checked={settings.showFriends}
          onChange={async (on) => onSettings(await api.updateSettings({ showFriends: on }))}
        />
      </Card>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">{t('Troubleshooting')}</h2>
        <div className="flex flex-wrap gap-2">
          <Button title={t("GameHub's own log files, useful for bug reports")} onClick={() => void api.openLogFolder()}>
            <FolderOpen className="size-4" aria-hidden />
            {t('Open log folder')}
          </Button>
        </div>
      </Card>

      <UpdateCard />
      <p className="px-1 pb-2 font-ui text-[11px] text-muted">
        {t('Server regions:')}{' '}
        <button type="button" className="hover:text-accent" onClick={() => void api.openIpDataCredit('gamehubdb')}>
          IP address data powered by IPinfo
        </button>
        {' · '}
        <button type="button" className="hover:text-accent" onClick={() => void api.openIpDataCredit('gamehub')}>
          IP Geolocation by DB-IP
        </button>{' '}
        (CC BY 4.0)
      </p>
    </>
  );
}

function DayzTab({ settings, onSettings, env, refreshEnv, onOpenMods }: TabProps & { onOpenMods?: () => void }) {
  const [scanLan, setScanLanState] = useState(getScanLan);
  const save = (patch: SettingsPatch) => void api.updateSettings(patch).then(onSettings);
  // Typed text saves by itself shortly after the last key (no Save button, like every other setting).
  const [profileName, setProfileName] = useAutoSave(settings.profileName, (v) => save({ profileName: v.trim() }));
  const [extraArgs, setExtraArgs] = useAutoSave(settings.extraArgs, (v) => save({ extraArgs: v }));

  return (
    <>
      <SetupCheck game="dayz" env={env} onRefreshEnv={refreshEnv} />

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">{t('DayZ folder')}</h2>
        <PathRow label={t('Folder')} value={settings.dayzPath} ok={env?.dayzFound} onPick={async () => {
          const dir = await api.pickFolder(t('Select your DayZ folder'));
          if (dir) onSettings(await api.updateSettings({ dayzPath: dir }));
        }} />
        <div className="flex items-center gap-3">
          <Button onClick={async () => onSettings(await api.detectPaths())}>{t('Detect automatically')}</Button>
          {env?.localBuild && <span className="text-sm text-muted">{t('DayZ build {build}', { build: env.localBuild })}</span>}
        </div>
      </Card>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">{t('Launch')}</h2>
        <ProfileField value={profileName} onChange={setProfileName} />
        <div className="space-y-2">
          <SwitchRow
            label={t('Windowed mode')}
            hint={t('Starts DayZ in a window instead of fullscreen (-window).')}
            checked={settings.windowed}
            onChange={(on) => save({ windowed: on })}
          />
          <SwitchRow
            label={t('Faster start')}
            hint={t('Skips loading the map behind the main menu (-world=empty).')}
            checked={settings.emptyWorld}
            onChange={(on) => save({ emptyWorld: on })}
          />
        </div>
        <ArgsField
          value={extraArgs}
          onChange={setExtraArgs}
          placeholder="-world=empty -cpuCount=4"
          hint={t('-connect, -port, -mod and -password are set by GameHub and ignored here.')}
        />
      </Card>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">{t('Servers')}</h2>
        {env?.discordAvailable && (
          <SwitchRow
            label={t('Discord status')}
            hint={t('While you play, your Discord profile shows the server you joined and a Join button for friends. Set through the Discord app on your PC.')}
            checked={settings.discordStatus}
            onChange={(on) => save({ discordStatus: on })}
          />
        )}
        {env?.discordAvailable && settings.discordStatus && (
          <SwitchRow
            label={t('Show the server in Discord')}
            hint={t('Off: the status only says you are on a server, without its name or a Join button.')}
            checked={settings.discordShowServer}
            onChange={(on) => save({ discordShowServer: on })}
          />
        )}
        <SwitchRow
          label={t('Scan home network')}
          hint={t('Direct connect (on Browse) also lists DayZ servers running on other computers at home. Their query port must be reachable. Nothing leaves your network.')}
          checked={scanLan}
          onChange={(on) => {
            setScanLan(on);
            setScanLanState(on);
          }}
        />
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-sm text-ink">{t('Import from DZSA Launcher')}</div>
            <p className="mt-0.5 font-ui text-[11px] leading-snug text-muted">{t('Takes over your favorites and recently played servers. Servers already in GameHub are kept.')}</p>
          </div>
          <DzsaImportButton />
        </div>
      </Card>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">{t('Mods')}</h2>
        <div className="flex items-center justify-between gap-4">
          <p className="min-w-0 font-ui text-[11px] leading-snug text-muted">
            {t('Mod check: opens the Mods page and checks every installed mod; broken ones can be repaired with one click.')}
          </p>
          <Button
            className="shrink-0"
            title={t('Compares every installed mod with its Steam Workshop version and offers to repair broken ones')}
            onClick={() => {
              requestCheckAllMods();
              onOpenMods?.();
            }}
          >
            <FileSearch className="size-4" aria-hidden />
            {t('Check all mod files')}
          </Button>
        </div>
      </Card>

      <GameAccentCard game="dayz" />
    </>
  );
}

/** Launch parameters of the games GameHub starts through Steam (settings field per game). */
const EXTRA_ARGS = { rust: 'rustExtraArgs', '7dtd': 'sevenDaysExtraArgs', scum: 'scumExtraArgs', pz: 'pzExtraArgs', asa: 'asaExtraArgs' } as const;

/** Rust, 7 Days to Die, SCUM, Project Zomboid and ARK: GameHub only hands the join to Steam, so there is little to set. */
function OtherGameTab({ settings, onSettings, env, refreshEnv, game }: TabProps & { game: 'rust' | '7dtd' | 'scum' | 'pz' | 'asa' }) {
  const name = GAMES[game].name;
  const field = EXTRA_ARGS[game];
  const [extraArgs, setExtraArgs] = useAutoSave(settings[field], (v) => void api.updateSettings({ [field]: v }).then(onSettings));

  return (
    <>
      <SetupCheck game={game} env={env} onRefreshEnv={refreshEnv} />

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">{t('Launch')}</h2>
        <ArgsField
          value={extraArgs}
          onChange={setExtraArgs}
          placeholder={game === 'scum' ? '-windowed' : game === 'pz' ? '-safemode' : game === 'asa' ? '-nomansky' : '-screen-fullscreen 0'}
          hint={
            game === 'rust'
              ? t('Added when GameHub starts {game} through Steam, e.g. -screen-fullscreen 0 for a window. +connect is set by GameHub and ignored here.', { game: name })
              : game === 'scum'
                ? t('Added when GameHub starts SCUM through Steam, e.g. -windowed for a window. If SCUM is already running, GameHub only copies the address.')
                : game === 'pz'
                  ? t('Added when GameHub starts Project Zomboid through Steam, e.g. -safemode for weaker graphics cards. +connect and +password are set by GameHub and ignored here.')
                  : game === 'asa'
                    ? t('Added when GameHub starts ARK through Steam, e.g. -nomansky for a simpler sky. If ARK is already running, GameHub only copies the console command.')
                : t('Added when GameHub starts {game} through Steam, e.g. -screen-fullscreen 0 for a window. If the game is already running, GameHub only connects.', { game: name })
          }
        />
      </Card>

      {game === 'rust' && (
        <Card className="space-y-4 p-5">
          <h2 className="text-sm font-semibold">{t('Wipes')}</h2>
          <SwitchRow
            label={t('Wipe alerts for favorites')}
            hint={t('A Windows notice when one of your favorite Rust servers wipes, so you can be there from the start. Only while GameHub is running (it may be minimized).')}
            checked={settings.rustWipeAlerts}
            onChange={async (on) => onSettings(await api.updateSettings({ rustWipeAlerts: on }))}
          />
        </Card>
      )}

      {game === '7dtd' && <SevenDaysWorldsCard />}

      <GameAccentCard key={game} game={game} />
    </>
  );
}

function SevenDaysWorldsCard() {
  const [folder, setFolder] = useState<string | null | undefined>(undefined);
  const [keepDays, setKeepDays] = useState(getWorldsKeepDays);
  useEffect(() => {
    void api.listSevenDaysWorlds().then((w) => setFolder(w.folder), () => setFolder(null));
  }, []);

  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="text-sm font-semibold">{t('Worlds')}</h2>
        <p className="mt-1 text-xs text-muted">{t('Worlds 7 Days to Die downloaded from servers. Manage them on the Worlds page (globe icon).')}</p>
      </div>
      <div className="flex items-center gap-3">
        <span className="w-16 text-sm text-muted">{t('Folder')}</span>
        <code className="min-w-0 flex-1 truncate cut-button border border-line bg-field px-3 py-2 text-xs" title={folder ?? undefined}>
          {folder === undefined ? '…' : (folder ?? t('Not found'))}
        </code>
        <Button disabled={!folder} onClick={() => void api.openSevenDaysWorldsFolder()}>
          <FolderOpen className="size-4" aria-hidden />
          {t('Open folder')}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-sm text-ink">{t('Clean up keeps recent worlds')}</div>
          <p className="mt-0.5 font-ui text-[11px] leading-snug text-muted">{t('Worlds you played on within this time stay when you clean up (if that box is ticked).')}</p>
        </div>
        <Dropdown
          label={t('Clean up keeps recent worlds')}
          className="w-36"
          align="right"
          value={String(keepDays)}
          onChange={(v) => {
            setWorldsKeepDays(Number(v));
            setKeepDays(Number(v));
          }}
          options={WORLDS_KEEP_DAY_CHOICES.map((n) => ({ value: String(n), label: t('{n} days', { n }) }))}
        />
      </div>
    </Card>
  );
}

/**
 * Text that saves by itself 600 ms after the last change, and right away when the page closes.
 * Returns the text as typed and its setter.
 */
function useAutoSave(stored: string, persist: (value: string) => void): [string, (v: string) => void] {
  const [value, setValue] = useState(stored);
  const pending = useRef<string | null>(null);
  const persistRef = useRef(persist);
  persistRef.current = persist;

  useEffect(() => {
    if (pending.current === null) return;
    const timer = setTimeout(() => {
      if (pending.current !== null) persistRef.current(pending.current);
      pending.current = null;
    }, 600);
    return () => clearTimeout(timer);
  }, [value]);

  // Leaving the page (or the tab) within the 600 ms still saves.
  useEffect(
    () => () => {
      if (pending.current !== null) persistRef.current(pending.current);
    },
    [],
  );

  return [
    value,
    (v: string) => {
      pending.current = v === stored ? null : v;
      setValue(v);
    },
  ];
}

function ArgsField({ value, onChange, placeholder, hint }: { value: string; onChange: (v: string) => void; placeholder: string; hint: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm text-muted">{t('Additional launch parameters')}</span>
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="font-mono" spellCheck={false} />
      <span className="block text-xs text-muted">{hint}</span>
    </label>
  );
}

function SteamClientState({ env }: { env: EnvironmentStatus | null }) {
  if (!env) return null;
  return (
    <span className="text-sm text-muted">
      {t('Steam client')} {env.steamApiReady ? <Badge tone="good">{t('connected')}</Badge> : <Badge tone="warn">{t('not running')}</Badge>}
    </span>
  );
}

function PathRow({ label, value, ok, onPick }: { label: string; value: string | null; ok?: boolean; onPick: () => void }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-16 text-sm text-muted">{label}</span>
      <code className="min-w-0 flex-1 truncate cut-button border border-line bg-field px-3 py-2 text-xs">{value ?? t('Not found')}</code>
      {ok === undefined ? null : ok ? <Badge tone="good">{t('Found')}</Badge> : <Badge tone="bad">{t('Missing')}</Badge>}
      <Button className="shrink-0 whitespace-nowrap" onClick={onPick}>{t('Choose folder…')}</Button>
    </div>
  );
}
