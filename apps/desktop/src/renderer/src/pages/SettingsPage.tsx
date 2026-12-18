import { useEffect, useState } from 'react';
import type { EnvironmentStatus, Settings } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Badge, Button, Card, Input, SwitchRow } from '../components/ui';
import { ProfileField } from '../components/ProfileField';
import { ThemePicker } from '../components/ThemePicker';
import { SetupCheck } from '../components/SetupCheck';
import { UpdateCard } from '../components/AppUpdate';
import { DzsaImportButton } from '../components/DzsaImport';
import { getPinFilters, getScanLan, getStartGame, setPinFilters, setScanLan, setStartGame } from '../lib/prefs';
import { Dropdown } from '../components/Dropdown';
import { GAME_IDS, GAMES } from '@gamehub/games';
import { requestCheckAllMods } from '../lib/mod-format';
import { FileSearch, FolderOpen } from 'lucide-react';
import { t } from '../lib/i18n';

export function SettingsPage({ settings, onSettings, onOpenMods }: { settings: Settings; onSettings: (s: Settings) => void; onOpenMods?: () => void }) {
  const [env, setEnv] = useState<EnvironmentStatus | null>(null);
  const [profileName, setProfileName] = useState(settings.profileName);
  const [extraArgs, setExtraArgs] = useState(settings.extraArgs);
  const [windowed, setWindowed] = useState(settings.windowed);
  const [emptyWorld, setEmptyWorld] = useState(settings.emptyWorld);
  const [saved, setSaved] = useState(false);
  const [scanLan, setScanLanState] = useState(getScanLan);
  const [pinFilters, setPinFiltersState] = useState(getPinFilters);
  const [startGame, setStartGameState] = useState<string>(() => getStartGame() ?? 'ask');

  useEffect(() => {
    void api.getEnvironment().then(setEnv);
  }, [settings.steamPath, settings.dayzPath]);

  // "Steam client: not running" switches to "connected" by itself once Steam has started.
  const steamReady = env?.steamApiReady ?? true;
  useEffect(() => {
    if (steamReady) return;
    const timer = setInterval(() => void api.getEnvironment().then(setEnv), 5_000);
    return () => clearInterval(timer);
  }, [steamReady]);

  async function pick(field: 'steamPath' | 'dayzPath') {
    const dir = await api.pickFolder(field === 'steamPath' ? t('Select your Steam folder') : t('Select your DayZ folder'));
    if (dir) onSettings(await api.updateSettings({ [field]: dir }));
  }

  async function save() {
    onSettings(await api.updateSettings({ profileName: profileName.trim(), extraArgs, windowed, emptyWorld }));
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-3xl space-y-5 p-5">
      <h1 className="text-lg font-semibold">{t('Settings')}</h1>

      <SetupCheck />

      <Card className="space-y-4 p-5">
        <div>
          <h2 className="text-sm font-semibold">{t('Theme')}</h2>
          <p className="mt-1 text-xs text-muted">{t('System follows Windows, e.g. light during the day and dark in the evening.')}</p>
        </div>
        <ThemePicker />
      </Card>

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
              setStartGame(v === 'ask' ? null : GAME_IDS.find((id) => id === v) ?? null);
              setStartGameState(v);
            }}
            options={[{ value: 'ask', label: t('Ask every time') }, ...GAME_IDS.map((id) => ({ value: id, label: GAMES[id].name }))]}
          />
        </div>
      </Card>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">{t('Game folders')}</h2>
        <PathRow label="Steam" value={settings.steamPath} ok={env?.steamFound} onPick={() => pick('steamPath')} />
        <PathRow label="DayZ" value={settings.dayzPath} ok={env?.dayzFound} onPick={() => pick('dayzPath')} />
        <div className="flex items-center gap-3">
          <Button onClick={async () => onSettings(await api.detectPaths())}>{t('Detect automatically')}</Button>
          {env && (
            <span className="text-sm text-muted">
              {t('Steam client')} {env.steamApiReady ? <Badge tone="good">{t('connected')}</Badge> : <Badge tone="warn">{t('not running')}</Badge>}
              {env.localBuild && <span className="ml-3">{t('DayZ build {build}', { build: env.localBuild })}</span>}
            </span>
          )}
        </div>
      </Card>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">{t('Launch')}</h2>
        <ProfileField value={profileName} onChange={setProfileName} />
        <div className="space-y-2">
          <SwitchRow
            label={t('Windowed mode')}
            hint={t('Starts DayZ in a window instead of fullscreen (-window).')}
            checked={windowed}
            onChange={setWindowed}
          />
          <SwitchRow
            label={t('Faster start')}
            hint={t('Skips loading the map behind the main menu (-world=empty).')}
            checked={emptyWorld}
            onChange={setEmptyWorld}
          />
        </div>
        <label className="block space-y-1.5">
          <span className="text-sm text-muted">{t('Additional launch parameters')}</span>
          <Input value={extraArgs} onChange={(e) => setExtraArgs(e.target.value)} placeholder="-world=empty -cpuCount=4" className="font-mono" />
          <span className="block text-xs text-muted">{t('-connect, -port, -mod and -password are set by GameHub and ignored here.')}</span>
        </label>
        <div className="flex items-center gap-3">
          <Button variant="primary" onClick={save}>
            {t('Save')}
          </Button>
          {saved && <span className="text-sm text-good">{t('Saved')}</span>}
        </div>
      </Card>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">{t('Servers')}</h2>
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
        {env?.discordAvailable && (
          <SwitchRow
            label={t('Discord status')}
            hint={t('While you play, your Discord profile shows the server you joined and a Join button for friends. Set through the Discord app on your PC.')}
            checked={settings.discordStatus}
            onChange={async (on) => onSettings(await api.updateSettings({ discordStatus: on }))}
          />
        )}
        {env?.discordAvailable && settings.discordStatus && (
          <SwitchRow
            label={t('Show the server in Discord')}
            hint={t('Off: the status only says you are on a server, without its name or a Join button.')}
            checked={settings.discordShowServer}
            onChange={async (on) => onSettings(await api.updateSettings({ discordShowServer: on }))}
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
        <h2 className="text-sm font-semibold">{t('Troubleshooting')}</h2>
        <div className="flex flex-wrap gap-2">
          <Button
            title={t('Compares every installed mod with its Steam Workshop version and offers to repair broken ones')}
            onClick={() => {
              requestCheckAllMods();
              onOpenMods?.();
            }}
          >
            <FileSearch className="size-4" aria-hidden />
            {t('Check all mod files')}
          </Button>
          <Button title={t("GameHub's own log files, useful for bug reports")} onClick={() => void api.openLogFolder()}>
            <FolderOpen className="size-4" aria-hidden />
            {t('Open log folder')}
          </Button>
        </div>
        <p className="font-ui text-[11px] leading-snug text-muted">
          {t('Mod check: opens the Mods page and checks every installed mod; broken ones can be repaired with one click.')}
        </p>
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
      </div>
    </div>
  );
}


function PathRow({ label, value, ok, onPick }: { label: string; value: string | null; ok?: boolean; onPick: () => void }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-16 text-sm text-muted">{label}</span>
      <code className="min-w-0 flex-1 truncate rounded-md border border-line bg-field px-3 py-2 text-xs">{value ?? t('Not found')}</code>
      {ok === undefined ? null : ok ? <Badge tone="good">{t('Found')}</Badge> : <Badge tone="bad">{t('Missing')}</Badge>}
      <Button onClick={onPick}>{t('Browse')}</Button>
    </div>
  );
}
