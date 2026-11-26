import { useEffect, useState } from 'react';
import type { Settings } from '../../shared/ipc';
import { api } from './lib/api';
import { Spinner } from './components/ui';
import { ServersPage } from './pages/ServersPage';
import { ModsPage } from './pages/ModsPage';
import { SettingsPage } from './pages/SettingsPage';

type Page = 'servers' | 'mods' | 'settings';

const NAV: Array<{ id: Page; label: string }> = [
  { id: 'servers', label: 'Servers' },
  { id: 'mods', label: 'Mods' },
  { id: 'settings', label: 'Settings' },
];

export function App() {
  const [page, setPage] = useState<Page>('servers');
  const [settings, setSettings] = useState<Settings | null>(null);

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
      <nav className="flex w-52 shrink-0 flex-col border-r border-line bg-panel">
        <div className="px-5 py-5">
          <div className="text-xl font-bold tracking-wide">
            GAME<span className="text-accent">HUB</span>
          </div>
          <div className="text-xs text-muted">DayZ launcher</div>
        </div>
        <ul className="space-y-1 px-3">
          {NAV.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => setPage(item.id)}
                className={`w-full rounded-md px-3 py-2 text-left text-sm transition ${page === item.id ? 'bg-panel-2 text-ink' : 'text-muted hover:text-ink'}`}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 flex-1 overflow-hidden">
        {page === 'servers' && <ServersPage settings={settings} onSettings={setSettings} />}
        {page === 'mods' && <ModsPage />}
        {page === 'settings' && <SettingsPage settings={settings} onSettings={setSettings} />}
      </div>
    </div>
  );
}
