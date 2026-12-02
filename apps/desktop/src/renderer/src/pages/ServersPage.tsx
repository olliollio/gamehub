import { useCallback, useEffect, useRef, useState } from 'react';
import type { SavedServer, ServerDetails, ServerSummary, Settings } from '../../../shared/ipc';
import { api } from '../lib/api';
import { RefreshCw, WifiOff } from 'lucide-react';
import { CopyAddress, NoteField, ServerPanel } from '../components/ServerPanel';
import { SECTION_HEAD } from '../components/DirectConnect';
import { Badge, Button, Card, Notice, Spinner, StarIcon } from '../components/ui';
import { DirectConnect } from '../components/DirectConnect';
import { DzsaImportButton } from '../components/DzsaImport';
import { useHoverGlide } from '../components/HoverGlide';

const key = (s: { host: string; port: number }) => `${s.host}:${s.port}`;

export function ServersPage({ settings, onSettings }: { settings: Settings; onSettings: (s: Settings) => void }) {
  const [selected, setSelected] = useState<ServerDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summaries, setSummaries] = useState<Record<string, ServerSummary>>({});

  // Only the last click counts: an offline server takes seconds to time out, and its late answer
  // must not land on top of a server picked after it.
  const latest = useRef(0);
  const [pending, setPending] = useState<string | null>(null);
  const [offline, setOffline] = useState<{ server: SavedServer; error: string } | null>(null);

  /** Opens a server. `saved` is set when it was picked from Favorites / Recently played. */
  const query = useCallback(async (addr: string, queryPort?: number, saved?: SavedServer) => {
    const id = ++latest.current;
    setLoading(true);
    setPending(saved ? key(saved) : null);
    setError(null);
    const result = await api.queryServer(addr, queryPort);
    if (id !== latest.current) return;
    setLoading(false);
    setPending(null);
    if (result.ok) {
      setSelected(result.value);
      setOffline(null);
    } else if (saved) {
      // A saved server that does not answer gets the short offline view instead of an error up in Direct Connect.
      setSelected(null);
      setOffline({ server: saved, error: result.error });
    } else setError(result.error);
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

  // Opening the page shows the first favorite (or the last server played) right away instead of an empty half.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const first = settings.favorites[0] ?? settings.recent[0];
    if (first) void query(key(first), first.queryPort, first);
  }, [settings.favorites, settings.recent, query]);

  const isFavorite = selected ? settings.favorites.some((f) => key(f) === key(selected)) : false;
  /** The server shown on the right, marked in the lists. */
  const shown = selected ? key(selected) : offline ? key(offline.server) : null;

  async function toggleFavorite() {
    if (!selected) return;
    onSettings(await api.toggleFavorite({ host: selected.host, port: selected.port, queryPort: selected.queryPort, name: selected.name }));
  }

  return (
    <div className="flex h-full gap-5 p-5">
      {/* Wider list column (Olli, 2026-12-01) so long server names are cut later; the details take the rest. */}
      <aside className="flex min-h-0 w-[clamp(20rem,45%,36rem)] shrink-0 flex-col gap-4 overflow-y-auto">
        <DirectConnect loading={loading} error={error} onQuery={(addr, queryPort) => void query(addr, queryPort)} />

        <ServerList title="Favorites" listClassName="max-h-[28rem]" servers={settings.favorites} summaries={summaries} pending={pending} active={shown} onPick={(s) => query(key(s), s.queryPort, s)} empty="Star a server to keep it here." />
        <ServerList title="Recently played" servers={settings.recent} summaries={summaries} pending={pending} active={shown} onPick={(s) => query(key(s), s.queryPort, s)} empty="Servers you join appear here." />
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={refreshList} title="Asks every saved server for its current players and ping">
            <RefreshCw className="size-3.5" aria-hidden />
            Refresh players
          </Button>
          <DzsaImportButton />
        </div>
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
        ) : offline ? (
          <OfflinePanel
            server={offline.server}
            error={offline.error}
            busy={pending === key(offline.server)}
            isFavorite={settings.favorites.some((f) => key(f) === key(offline.server))}
            isRecent={settings.recent.some((r) => key(r) === key(offline.server))}
            onRetry={() => query(key(offline.server), offline.server.queryPort, offline.server)}
            onToggleFavorite={async () => onSettings(await api.toggleFavorite(offline.server))}
            onRemoveRecent={async () => onSettings(await api.removeRecent(key(offline.server)))}
            note={settings.notes[key(offline.server)] ?? ''}
            onSaveNote={async (text) => onSettings(await api.setServerNote(key(offline.server), text))}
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
  pending,
  active,
  onPick,
  empty,
  listClassName = 'max-h-72',
}: {
  title: string;
  /** Height limit of the list; it scrolls beyond that. */
  listClassName?: string;
  servers: SavedServer[];
  summaries: Record<string, ServerSummary>;
  /** Server being asked right now: shows a spinner instead of its dot. */
  pending: string | null;
  /** Server shown on the right: green bar on the left, like the selected row in Browse. */
  active: string | null;
  onPick: (s: SavedServer) => void;
  empty: string;
}) {
  const glide = useHoverGlide<HTMLUListElement>();
  return (
    <Card className="flex min-h-0 flex-col overflow-hidden">
      <h3 className={SECTION_HEAD}>{title}</h3>
      {servers.length === 0 ? (
        <p className="px-4 py-3 font-ui text-[13px] text-muted">{empty}</p>
      ) : (
        <ul ref={glide.ref} {...glide.handlers} className={`${listClassName} relative overflow-y-auto`}>
          {glide.highlight}
          {servers.map((s) => {
            const sum = summaries[key(s)];
            return (
              <li key={key(s)}>
                <button
                  type="button"
                  data-glide
                  aria-current={active === key(s) || undefined}
                  onClick={() => onPick(s)}
                  className={`relative flex w-full items-center gap-3 px-4 py-2 text-left ${active === key(s) ? 'bg-panel-2 shadow-[inset_3px_0_0_var(--color-accent)]' : ''}`}
                >
                  {pending === key(s) ? (
                    <span className="-mx-1 flex shrink-0 text-muted">
                      <Spinner />
                    </span>
                  ) : (
                    <span className={`h-2 w-2 shrink-0 rounded-full ${sum ? (sum.online ? 'bg-good' : 'bg-bad') : 'bg-line'}`} />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm" title={sum?.name ?? s.name ?? key(s)}>{sum?.name ?? s.name ?? key(s)}</span>
                    <span className="block truncate font-mono text-[11px] text-muted">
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

/**
 * A saved server that does not answer (restart, wipe, gone): no mods or join button, but the
 * address, the player's note and a way to try again or tidy the lists.
 */
function OfflinePanel({
  server,
  error,
  busy,
  isFavorite,
  isRecent,
  onRetry,
  onToggleFavorite,
  onRemoveRecent,
  note,
  onSaveNote,
}: {
  server: SavedServer;
  error: string;
  busy: boolean;
  isFavorite: boolean;
  isRecent: boolean;
  onRetry: () => void;
  onToggleFavorite: () => void;
  onRemoveRecent: () => void;
  note: string;
  onSaveNote: (text: string) => void;
}) {
  const address = key(server);
  return (
    <Card className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-line p-5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleFavorite}
            title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            className={`-ml-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded hover:bg-bg/60 ${isFavorite ? 'text-accent' : 'text-muted/40 hover:text-muted'}`}
          >
            <StarIcon />
          </button>
          <h2 className="truncate font-display text-lg font-semibold" title={server.name ?? address}>
            {server.name ?? address}
          </h2>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
          <CopyAddress address={address} />
          <Badge tone="bad">Offline</Badge>
        </div>
      </header>
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
        <div className="flex items-start gap-3">
          <WifiOff className="mt-0.5 size-5 shrink-0 text-bad" aria-hidden />
          <div className="space-y-1">
            <p className="text-ink">This server is not answering right now.</p>
            <p className="text-sm text-muted">It may be restarting or wiping. Mods and the join button appear as soon as it answers again.</p>
          </div>
        </div>
        <Notice tone="bad">{error}</Notice>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={onRetry} disabled={busy}>
            {busy ? <Spinner /> : <RefreshCw className="size-4" aria-hidden />}
            Try again
          </Button>
          {isFavorite && <Button onClick={onToggleFavorite}>Remove from favorites</Button>}
          {isRecent && <Button onClick={onRemoveRecent}>Remove from recently played</Button>}
        </div>
        <div className="mt-auto">
          <NoteField key={address} note={note} onSave={onSaveNote} />
        </div>
      </div>
    </Card>
  );
}
