import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BrowseList, BrowseServer, ServerDetails, Settings } from '../../../shared/ipc';
import { api } from '../lib/api';
import { ServerPanel } from '../components/ServerPanel';
import { Badge, Button, Card, Input, Notice, Spinner } from '../components/ui';

type ModFilter = 'all' | 'modded' | 'vanilla' | 'ready';
type Perspective = 'all' | '1PP' | '3PP';
type Sort = 'players' | 'name' | 'free';

const PAGE = 150;
const key = (s: { host: string; port: number }) => `${s.host}:${s.port}`;

export function BrowsePage({ settings, onSettings }: { settings: Settings; onSettings: (s: Settings) => void }) {
  const [list, setList] = useState<BrowseList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [map, setMap] = useState('all');
  const [perspective, setPerspective] = useState<Perspective>('all');
  const [mods, setMods] = useState<ModFilter>('all');
  const [hideFull, setHideFull] = useState(false);
  const [sort, setSort] = useState<Sort>('players');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<ServerDetails | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await api.listServers();
    setLoading(false);
    if (result.ok) {
      setList(result.value);
      setError(null);
    } else setError(result.error);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const maps = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of list?.servers ?? []) counts.set(s.map, (counts.get(s.map) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m);
  }, [list]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const result = (list?.servers ?? []).filter(
      (s) =>
        (!q || s.name.toLowerCase().includes(q) || s.address.includes(q)) &&
        (map === 'all' || s.map === map) &&
        (perspective === 'all' || s.perspective === perspective) &&
        (!hideFull || s.players < s.maxPlayers) &&
        (mods === 'all' ||
          (mods === 'vanilla' && s.modCount === 0) ||
          (mods === 'modded' && (s.modCount ?? (s.modded ? 1 : 0)) > 0) ||
          (mods === 'ready' && s.missingMods === 0)),
    );
    const sorters: Record<Sort, (a: BrowseServer, b: BrowseServer) => number> = {
      players: (a, b) => b.players - a.players,
      name: (a, b) => a.name.localeCompare(b.name),
      free: (a, b) => b.maxPlayers - b.players - (a.maxPlayers - a.players),
    };
    return result.sort(sorters[sort]);
  }, [list, search, map, perspective, mods, hideFull, sort]);

  useEffect(() => setLimit(PAGE), [search, map, perspective, mods, hideFull, sort]);

  async function open(s: BrowseServer) {
    setOpening(s.address);
    setOpenError(null);
    const result = await api.queryServer(s.address, s.queryPort);
    setOpening(null);
    if (result.ok) setSelected(result.value);
    else setOpenError(result.error);
  }

  const isFavorite = selected ? settings.favorites.some((f) => key(f) === key(selected)) : false;
  const totalPlayers = useMemo(() => (list?.servers ?? []).reduce((sum, s) => sum + s.players, 0), [list]);

  return (
    <div className="flex h-full gap-5 p-5">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-center gap-2">
          <Input placeholder="Search name or address" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Button variant="ghost" onClick={load} disabled={loading}>
            {loading ? <Spinner /> : "Refresh"}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={map} onChange={setMap} options={[['all', 'All maps'], ...maps.map((m) => [m, m] as [string, string])]} />
          <Select value={perspective} onChange={(v) => setPerspective(v as Perspective)} options={[['all', '1PP + 3PP'], ['1PP', '1PP only'], ['3PP', '3PP only']]} />
          <Select
            value={mods}
            onChange={(v) => setMods(v as ModFilter)}
            options={[
              ['all', 'Modded + vanilla'],
              ['modded', 'Modded'],
              ['vanilla', 'Vanilla'],
              ['ready', 'All mods installed'],
            ]}
          />
          <Select value={sort} onChange={(v) => setSort(v as Sort)} options={[['players', 'Most players'], ['free', 'Most free slots'], ['name', 'Name']]} />
          <label className="flex items-center gap-2 text-sm text-muted">
            <input type="checkbox" checked={hideFull} onChange={(e) => setHideFull(e.target.checked)} className="accent-[var(--color-accent)]" /> Hide full
          </label>
        </div>

        {error && <Notice tone="bad">{error}</Notice>}
        {openError && <Notice tone="bad">{openError}</Notice>}

        <div className="text-xs uppercase tracking-wide text-muted">
          {list ? `${filtered.length} servers · ${totalPlayers.toLocaleString()} players online` : null}
        </div>
        <Card className="min-h-0 flex-1 overflow-y-auto">
          {!list ? (
            <div className="flex items-center gap-2 p-5 text-muted">{loading ? <><Spinner /> Loading servers…</> : "No server list."}</div>
          ) : (
            <ul>
              {filtered.slice(0, limit).map((s) => (
                <li key={s.address}>
                  <button
                    type="button"
                    onClick={() => open(s)}
                    className={`flex w-full items-center gap-3 border-b border-line/60 px-4 py-2 text-left text-sm hover:bg-panel-2 ${selected && key(selected) === s.address ? "bg-panel-2" : ""}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        {opening === s.address && <Spinner />}
                        <span className="truncate" title={s.name}>
                          {s.name}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted">
                        <span className="font-mono">{s.address}</span> · {s.map}
                        {s.perspective ? ` · ${s.perspective}` : ""}
                        {s.gameTime ? ` · ${s.gameTime}` : ""}
                      </span>
                    </span>
                    <span className="shrink-0">
                      {s.modCount === null ? (
                        <span className="text-xs text-muted">{s.modded ? "mods ?" : ""}</span>
                      ) : s.modCount === 0 ? (
                        <Badge>Vanilla</Badge>
                      ) : s.missingMods === 0 ? (
                        <Badge tone="good">{s.modCount} mods ready</Badge>
                      ) : (
                        <Badge tone="warn">
                          {s.missingMods}/{s.modCount} missing
                        </Badge>
                      )}
                    </span>
                    <span className="w-20 shrink-0 text-right tabular-nums">
                      {s.players}/{s.maxPlayers}
                      {s.queue ? <span className="block text-xs text-warn">+{s.queue} queue</span> : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {filtered.length > limit && (
            <div className="p-3 text-center">
              <Button variant="ghost" onClick={() => setLimit((l) => l + PAGE)}>
                Show more ({filtered.length - limit} left)
              </Button>
            </div>
          )}
        </Card>
      </div>

      {selected && (
        <div className="flex w-[480px] shrink-0 flex-col">
          <ServerPanel
            server={selected}
            isFavorite={isFavorite}
            onToggleFavorite={async () =>
              onSettings(await api.toggleFavorite({ host: selected.host, port: selected.port, queryPort: selected.queryPort, name: selected.name }))
            }
            onRefresh={() => open({ address: key(selected), queryPort: selected.queryPort } as BrowseServer)}
            onJoined={async () => onSettings(await api.getSettings())}
            onClose={() => setSelected(null)}
          />
        </div>
      )}
    </div>
  );
}

function Select({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: Array<[string, string]> }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="rounded-md border border-line bg-bg px-2.5 py-2 text-sm text-ink outline-none focus:border-accent"
    >
      {options.map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  );
}
