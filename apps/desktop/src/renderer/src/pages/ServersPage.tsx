import { useCallback, useEffect, useState } from 'react';
import type { SavedServer, ServerDetails, ServerSummary, Settings } from '../../../shared/ipc';
import { api } from '../lib/api';
import { ServerPanel } from '../components/ServerPanel';
import { Button, Card } from '../components/ui';
import { DirectConnect } from '../components/DirectConnect';
import { DzsaImportButton } from '../components/DzsaImport';

const key = (s: { host: string; port: number }) => `${s.host}:${s.port}`;

export function ServersPage({ settings, onSettings }: { settings: Settings; onSettings: (s: Settings) => void }) {
  const [selected, setSelected] = useState<ServerDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summaries, setSummaries] = useState<Record<string, ServerSummary>>({});

  const query = useCallback(async (addr: string, queryPort?: number) => {
    setLoading(true);
    setError(null);
    const result = await api.queryServer(addr, queryPort);
    setLoading(false);
    if (result.ok) setSelected(result.value);
    else setError(result.error);
  }, []);

  const refreshList = useCallback(async () => {
    const list = [...settings.favorites, ...settings.recent.filter((r) => !settings.favorites.some((f) => key(f) === key(r)))];
    if (list.length === 0) return;
    const results = await api.queryServers(list);
    setSummaries(Object.fromEntries(results.map((r) => [key(r), r])));
  }, [settings.favorites, settings.recent]);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  const isFavorite = selected ? settings.favorites.some((f) => key(f) === key(selected)) : false;

  async function toggleFavorite() {
    if (!selected) return;
    onSettings(await api.toggleFavorite({ host: selected.host, port: selected.port, queryPort: selected.queryPort, name: selected.name }));
  }

  return (
    <div className="flex h-full gap-5 p-5">
      <aside className="flex min-h-0 w-80 shrink-0 flex-col gap-4 overflow-y-auto">
        <DirectConnect loading={loading} error={error} onQuery={(addr, queryPort) => void query(addr, queryPort)} />

        <ServerList title="Favorites" servers={settings.favorites} summaries={summaries} onPick={(s) => query(key(s), s.queryPort)} empty="Star a server to keep it here." />
        <ServerList title="Recently played" servers={settings.recent} summaries={summaries} onPick={(s) => query(key(s), s.queryPort)} empty="Servers you join appear here." />
        <Button variant="ghost" onClick={refreshList}>
          Refresh player counts
        </Button>
        <DzsaImportButton />
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        {selected ? (
          <ServerPanel
            server={selected}
            isFavorite={isFavorite}
            onToggleFavorite={toggleFavorite}
            onRefresh={() => query(key(selected), selected.queryPort)}
            onJoined={async () => onSettings(await api.getSettings())}
            note={settings.notes[key(selected)] ?? ''}
            onSaveNote={async (text) => onSettings(await api.setServerNote(key(selected), text))}
          />
        ) : (
          <Card className="flex flex-1 items-center justify-center p-10 text-center text-muted">
            <div className="max-w-md space-y-2">
              <p className="text-base text-ink">Pick a server</p>
              <p>Enter a server address or choose a favorite. GameHub reads the mod list straight from the server, downloads missing mods through Steam and starts DayZ.</p>
            </div>
          </Card>
        )}
      </main>
    </div>
  );
}

function ServerList({
  title,
  servers,
  summaries,
  onPick,
  empty,
}: {
  title: string;
  servers: SavedServer[];
  summaries: Record<string, ServerSummary>;
  onPick: (s: SavedServer) => void;
  empty: string;
}) {
  return (
    <Card className="flex min-h-0 flex-col">
      <h3 className="border-b border-line px-4 py-2.5 text-xs uppercase tracking-wide text-muted">{title}</h3>
      {servers.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted">{empty}</p>
      ) : (
        <ul className="max-h-72 overflow-y-auto">
          {servers.map((s) => {
            const sum = summaries[key(s)];
            return (
              <li key={key(s)}>
                <button type="button" onClick={() => onPick(s)} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-panel-2">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${sum ? (sum.online ? 'bg-good' : 'bg-bad') : 'bg-line'}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{sum?.name ?? s.name ?? key(s)}</span>
                    <span className="block truncate text-xs text-muted">
                      {sum?.online ? `${sum.players}/${sum.maxPlayers} · ${sum.map} · ${sum.pingMs} ms` : key(s)}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
