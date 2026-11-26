import { useEffect, useState } from 'react';
import type { EnvironmentStatus, Settings } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Badge, Button, Card, Input, Notice } from '../components/ui';

export function SettingsPage({ settings, onSettings }: { settings: Settings; onSettings: (s: Settings) => void }) {
  const [env, setEnv] = useState<EnvironmentStatus | null>(null);
  const [profileName, setProfileName] = useState(settings.profileName);
  const [extraArgs, setExtraArgs] = useState(settings.extraArgs);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void api.getEnvironment().then(setEnv);
  }, [settings.steamPath, settings.dayzPath]);

  async function pick(field: 'steamPath' | 'dayzPath') {
    const dir = await api.pickFolder(field === 'steamPath' ? 'Select your Steam folder' : 'Select your DayZ folder');
    if (dir) onSettings(await api.updateSettings({ [field]: dir }));
  }

  async function save() {
    onSettings(await api.updateSettings({ profileName: profileName.trim(), extraArgs }));
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-5">
      <h1 className="text-lg font-semibold">Settings</h1>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">Game folders</h2>
        <PathRow label="Steam" value={settings.steamPath} ok={env?.steamFound} onPick={() => pick('steamPath')} />
        <PathRow label="DayZ" value={settings.dayzPath} ok={env?.dayzFound} onPick={() => pick('dayzPath')} />
        <div className="flex items-center gap-3">
          <Button onClick={async () => onSettings(await api.detectPaths())}>Detect automatically</Button>
          {env && (
            <span className="text-sm text-muted">
              Steam client {env.steamApiReady ? <Badge tone="good">connected</Badge> : <Badge tone="warn">not running</Badge>}
              {env.localBuild && <span className="ml-3">DayZ build {env.localBuild}</span>}
            </span>
          )}
        </div>
        {env && !env.steamApiReady && <Notice>Start Steam so GameHub can download mods for you. Without it, Workshop pages open in Steam instead.</Notice>}
      </Card>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold">Launch</h2>
        <label className="block space-y-1.5">
          <span className="text-sm text-muted">Character name (optional)</span>
          <Input value={profileName} maxLength={64} onChange={(e) => setProfileName(e.target.value)} placeholder="Survivor" />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm text-muted">Additional launch parameters</span>
          <Input value={extraArgs} onChange={(e) => setExtraArgs(e.target.value)} placeholder="-world=empty -cpuCount=4" className="font-mono" />
          <span className="block text-xs text-muted">-connect, -port, -mod and -password are set by GameHub and ignored here.</span>
        </label>
        <div className="flex items-center gap-3">
          <Button variant="primary" onClick={save}>
            Save
          </Button>
          {saved && <span className="text-sm text-good">Saved</span>}
        </div>
      </Card>

      {env && <p className="text-xs text-muted">GameHub {env.appVersion}</p>}
    </div>
  );
}

function PathRow({ label, value, ok, onPick }: { label: string; value: string | null; ok?: boolean; onPick: () => void }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-16 text-sm text-muted">{label}</span>
      <code className="min-w-0 flex-1 truncate rounded-md border border-line bg-bg px-3 py-2 text-xs">{value ?? 'Not found'}</code>
      {ok === undefined ? null : ok ? <Badge tone="good">Found</Badge> : <Badge tone="bad">Missing</Badge>}
      <Button onClick={onPick}>Browse</Button>
    </div>
  );
}
