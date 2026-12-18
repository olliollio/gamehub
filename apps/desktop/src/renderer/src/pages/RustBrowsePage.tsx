import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CalendarClock, Gauge, Globe, Hammer, Pickaxe, RotateCcw, SearchX, Users, UsersRound } from 'lucide-react';
import {
  DEFAULT_RUST_FILTER,
  isDefaultRustFilter,
  matchesRustFilter,
  teamLabel,
  wipeAge,
  type RateFilter,
  type RustFilter,
  type RustMode,
  type TeamFilter,
} from '@gamehub/games';
import type { BrowseList, BrowseServer, ServerDetails } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Badge, Button, Card, CloseButton, Notice, Spinner, Toggle } from '../components/ui';
import { Dropdown, type DropdownOption } from '../components/Dropdown';
import { SortArrows } from '../components/SortHeader';
import { t } from '../lib/i18n';

/**
 * Rust server browser. Same look as the DayZ browser; the filters are Rust's own: wipe,
 * team limit, gather rate, mode and region.
 */

type SortKey = 'name' | 'wipe' | 'ping' | 'players';
type Sort = { key: SortKey; dir: 1 | -1 };

const PAGE = 150;
const GRID =
  'grid grid-cols-[minmax(0,1fr)_72px_64px_72px] items-center gap-2 @3xl:grid-cols-[minmax(0,1fr)_96px_80px_56px_72px_96px] @3xl:gap-3';
const WIDE_ONLY = 'hidden @3xl:block';
const DEFAULT_DIR: Record<SortKey, 1 | -1> = { name: 1, wipe: -1, ping: 1, players: -1 };

const WIPED: Array<[string, string]> = [
  ['0', 'Any wipe'],
  ['1', 'Wiped ≤ 1 day'],
  ['3', 'Wiped ≤ 3 days'],
  ['7', 'Wiped ≤ 7 days'],
];
const CYCLE: Array<[RustFilter['wipeCycle'], string]> = [
  ['any', 'Any cycle'],
  ['weekly', 'Weekly'],
  ['biweekly', 'Biweekly'],
  ['monthly', 'Monthly'],
];
const TEAM: Array<[TeamFilter, string]> = [
  ['any', 'Any team size'],
  ['solo', 'Solo'],
  ['duo', 'Duo'],
  ['trio', 'Trio'],
  ['quad', 'Quad'],
  ['nolimit', 'No limit'],
];
const RATE: Array<[RateFilter, string]> = [
  ['any', 'Any rate'],
  ['1x', '1x (vanilla)'],
  ['2x', '2x'],
  ['3x', '3x'],
  ['5x', '4x–5x'],
  ['10x', '6x and more'],
];
const MODE: Array<[RustMode | 'any', string]> = [
  ['any', 'Any mode'],
  ['vanilla', 'Vanilla'],
  ['modded', 'Modded'],
  ['pve', 'PvE'],
  ['hardcore', 'Hardcore'],
  ['softcore', 'Softcore'],
  ['roleplay', 'Roleplay'],
  ['creative', 'Creative'],
];
const REGION_NAMES: Record<string, string> = { EU: 'Europe', NA: 'North America', SA: 'South America', EA: 'East Asia', WA: 'West Asia', OC: 'Oceania', AF: 'Africa' };
const PING_LIMITS: Array<[string, string]> = [
  ['0', 'Any ping'],
  ['50', 'Ping ≤ 50 ms'],
  ['100', 'Ping ≤ 100 ms'],
  ['150', 'Ping ≤ 150 ms'],
];

const opts = <V extends string>(pairs: Array<[V, string]>): Array<DropdownOption<V>> => pairs.map(([value, label]) => ({ value, label }));

export function RustBrowsePage() {
  const [list, setList] = useState<BrowseList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [pings, setPings] = useState<Record<string, number | null>>({});
  const [pingRunning, setPingRunning] = useState(false);
  const pingVersion = useRef<number | undefined>(undefined);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<RustFilter>(DEFAULT_RUST_FILTER);
  const [maxPing, setMaxPing] = useState(0);
  const [hideFull, setHideFull] = useState(false);
  const [hideEmpty, setHideEmpty] = useState(false);
  const [sort, setSort] = useState<Sort>({ key: 'players', dir: -1 });
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<ServerDetails | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'bad' | 'good'; text: string } | null>(null);
  const set = <K extends keyof RustFilter>(k: K) => (v: RustFilter[K]) => setFilter((f) => ({ ...f, [k]: v }));
  const filtersActive = !isDefaultRustFilter(filter) || maxPing > 0 || hideFull || hideEmpty;

  const pullPings = useCallback(async () => {
    const snap = await api.getPings(pingVersion.current);
    pingVersion.current = snap.version;
    setPingRunning(snap.running);
    if (snap.full) setPings(snap.pings);
    else if (Object.keys(snap.pings).length > 0) setPings((prev) => ({ ...prev, ...snap.pings }));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    // Same as the DayZ page: clear the old message and keep the spinner up for a moment.
    setError(null);
    const [result] = await Promise.all([api.listServers('rust'), new Promise<void>((r) => setTimeout(r, 600))]);
    setLoading(false);
    if (!result.ok) return setError(result.error);
    setList(result.value);
    setLoadedAt(Date.now());
    await api.startPingSweep('rust');
    await pullPings();
  }, [pullPings]);

  useEffect(() => {
    void load();
  }, [load]);

  // Pings are shared with DayZ: a sweep that runs for DayZ takes the Rust list in and measures it
  // first, so the page keeps asking while servers are still waiting for their value.
  const waiting = useMemo(() => (list?.servers ?? []).some((s) => pings[s.address] === undefined), [list, pings]);
  useEffect(() => {
    if (!pingRunning && !waiting) return;
    const timer = setInterval(() => void pullPings(), 1000);
    return () => clearInterval(timer);
  }, [pingRunning, waiting, pullPings]);

  const regions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of list?.servers ?? []) if (s.rust?.region) counts.set(s.rust.region, (counts.get(s.rust.region) ?? 0) + 1);
    return [['any', 'Any region'] as [string, string], ...[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([r]) => [r, REGION_NAMES[r] ?? r] as [string, string])];
  }, [list]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = Date.now();
    const rows = (list?.servers ?? []).filter((s) => {
      if (q && !s.name.toLowerCase().includes(q) && !s.address.includes(q)) return false;
      if (hideFull && s.players >= s.maxPlayers) return false;
      if (hideEmpty && s.players === 0) return false;
      if (maxPing > 0) {
        const ms = pings[s.address];
        if (ms === undefined || ms === null || ms > maxPing) return false;
      }
      return matchesRustFilter(s.rust, filter, now);
    });
    const value = (s: BrowseServer): number | string => {
      switch (sort.key) {
        case 'name':
          return s.name.toLowerCase();
        case 'wipe':
          return s.rust?.lastWipe ?? 0;
        case 'ping':
          return pings[s.address] ?? Number.MAX_SAFE_INTEGER;
        default:
          return s.players;
      }
    };
    return rows.sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir || b.players - a.players;
    });
  }, [list, search, filter, hideFull, hideEmpty, maxPing, pings, sort]);

  // Visible rows are measured first (like the DayZ list).
  useEffect(() => {
    const timer = setTimeout(() => void api.prioritizePings(filtered.slice(0, limit).map((s) => s.address)), 200);
    return () => clearTimeout(timer);
  }, [filtered, limit]);

  const toggleSort = (k: SortKey) => setSort((s) => (s.key === k ? { key: k, dir: s.dir === 1 ? -1 : 1 } : { key: k, dir: DEFAULT_DIR[k] }));
  const resetFilters = () => {
    setFilter(DEFAULT_RUST_FILTER);
    setMaxPing(0);
    setHideFull(false);
    setHideEmpty(false);
  };

  async function open(s: BrowseServer) {
    setOpening(s.address);
    setNotice(null);
    const result = await api.queryServer(s.address, s.queryPort, 'rust');
    setOpening(null);
    if (!result.ok) return setNotice({ tone: 'bad', text: result.error });
    setSelected(result.value);
  }

  async function join(server: ServerDetails) {
    const result = await api.joinServer({ host: server.host, port: server.port, queryPort: server.queryPort, name: server.name, modIds: [] }, 'rust');
    setNotice(result.ok ? { tone: 'good', text: t('Steam is starting Rust and connecting to the server.') } : { tone: 'bad', text: t(result.error) });
  }

  const totalPlayers = useMemo(() => (list?.servers ?? []).reduce((sum, s) => sum + s.players, 0), [list]);

  return (
    <div className="flex h-full flex-col gap-4 p-5">
      <div className="flex items-center gap-3">
        <input
          placeholder="Search name or address"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-w-0 flex-1 rounded-md border border-line bg-field px-3 py-2.5 text-sm text-ink outline-none placeholder:text-muted/60 focus:border-accent"
        />
        <Button variant="primary" onClick={load} disabled={loading} title={t('Reload server list')}>
          {loading ? <Spinner /> : 'Reload'}
        </Button>
      </div>

      <div className="flex flex-col gap-filter-gap">
        <div className="flex flex-wrap items-center gap-2">
          <Dropdown label="Wipe" icon={CalendarClock} className="w-44" value={String(filter.wipedWithinDays)} onChange={(v) => set('wipedWithinDays')(Number(v))} options={opts(WIPED)} />
          <Dropdown label="Wipe cycle" icon={CalendarClock} className="w-36" value={filter.wipeCycle} onChange={set('wipeCycle')} options={opts(CYCLE)} />
          <Dropdown label="Team size" icon={UsersRound} className="w-44" value={filter.team} onChange={set('team')} options={opts(TEAM)} />
          <Dropdown label="Gather rate" icon={Pickaxe} className="w-40" value={filter.rate} onChange={set('rate')} options={opts(RATE)} />
          <Dropdown label="Mode" icon={Hammer} className="w-36" value={filter.mode} onChange={set('mode')} options={opts(MODE)} />
          <Dropdown label="Region" icon={Globe} className="w-44" value={filter.region} onChange={set('region')} options={opts(regions)} />
          <Dropdown label="Ping" icon={Gauge} className="w-40" value={String(maxPing)} onChange={(v) => setMaxPing(Number(v))} options={opts(PING_LIMITS)} />
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Toggle label="Hide full" checked={hideFull} onChange={setHideFull} />
          <Toggle label="Hide empty" checked={hideEmpty} onChange={setHideEmpty} />
          <Button variant="ghost" className="ml-auto" onClick={resetFilters} disabled={!filtersActive}>
            <RotateCcw className="size-4" aria-hidden />
            Reset filter
          </Button>
        </div>
      </div>
      <div className="-mt-1 font-ui text-[11px] uppercase tracking-wide text-muted">
        {list && `${filtered.length} servers · ${totalPlayers.toLocaleString()} players online`}
        {loadedAt && ` · updated ${new Date(loadedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`}
      </div>

      {error && <Notice tone="bad">{error}</Notice>}
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}

      <div className="flex min-h-0 flex-1 gap-5">
        <div className="@container flex min-w-0 flex-1 flex-col">
          <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className={`${GRID} h-list-head shrink-0 border-b border-line px-4 font-ui text-[13px] text-muted [scrollbar-gutter:stable]`}>
              <Header label="Name" k="name" sort={sort} onSort={toggleSort} />
              <Header label="Wiped" k="wipe" sort={sort} onSort={toggleSort} align="right" />
              <span className={`text-right ${WIDE_ONLY}`}>Team</span>
              <span className={`text-right ${WIDE_ONLY}`}>Rate</span>
              <Header label="Ping" k="ping" sort={sort} onSort={toggleSort} align="right" />
              <Header label="Players" k="players" sort={sort} onSort={toggleSort} align="right" />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
              {!list ? (
                <div className="flex items-center gap-2 p-5 text-muted">{loading ? <><Spinner /> Loading servers…</> : 'No server list.'}</div>
              ) : filtered.length === 0 ? (
                <div className="flex flex-col items-center gap-3 px-5 py-16 text-center">
                  <SearchX className="size-8 text-muted/60" aria-hidden />
                  <div className="text-ink">No servers match your filters.</div>
                  {filtersActive && <Button onClick={resetFilters}>Reset filter</Button>}
                </div>
              ) : (
                <ul>
                  {filtered.slice(0, limit).map((s) => (
                    <li key={s.address}>
                      <button
                        type="button"
                        onClick={() => open(s)}
                        className={`${GRID} w-full border-b border-line/60 px-4 py-2 text-left text-sm outline-none hover:bg-panel-2 focus-visible:bg-panel-2 ${
                          selected && `${selected.host}:${selected.port}` === s.address ? 'bg-panel-2 shadow-[inset_3px_0_0_var(--color-accent)]' : ''
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="flex items-center gap-2">
                            {opening === s.address && <Spinner />}
                            <span className="truncate" title={s.name}>
                              {s.name}
                            </span>
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-muted">
                            <span className="font-mono">{s.address}</span>
                            {s.rust?.region ? ` · ${s.rust.region}` : ''}
                            {s.rust?.wipeCycle ? ` · ${s.rust.wipeCycle}` : ''}
                            {s.rust?.modes.length ? ` · ${s.rust.modes.join(', ')}` : ''}
                          </span>
                        </span>
                        <span className="text-right font-mono text-[13px] text-muted">{wipeAge(s.rust?.lastWipe ?? null) ?? '–'}</span>
                        <span className={`text-right font-mono text-[13px] ${WIDE_ONLY}`}>{teamLabel(s.rust?.teamLimit ?? null) ?? '–'}</span>
                        <span className={`text-right font-mono text-[13px] ${WIDE_ONLY}`}>{s.rust?.gatherRate ? `${s.rust.gatherRate}x` : '–'}</span>
                        <span className="text-right">
                          <PingValue ms={pings[s.address]} />
                        </span>
                        <span className="text-right font-mono text-[13px] tabular-nums">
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
            </div>
          </Card>
        </div>
        {selected && <RustPanel server={selected} onJoin={() => join(selected)} onClose={() => setSelected(null)} />}
      </div>
    </div>
  );
}

function RustPanel({ server, onJoin, onClose }: { server: ServerDetails; onJoin: () => void; onClose: () => void }) {
  const r = server.rust;
  const facts: Array<[string, ReactNode]> = [
    ['Address', <span className="font-mono">{`${server.host}:${server.port}`}</span>],
    ['Players', `${server.players}/${server.maxPlayers}${server.queue ? ` (+${server.queue} queue)` : ''}`],
    ['Map', server.map],
    ['Last wipe', r?.lastWipe ? `${new Date(r.lastWipe).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} (${wipeAge(r.lastWipe)})` : 'unknown'],
    ['Wipe cycle', r?.wipeCycle ?? 'unknown'],
    ['Team size', teamLabel(r?.teamLimit ?? null) ?? 'unknown'],
    ['Gather rate', r?.gatherRate ? `${r.gatherRate}x` : 'unknown'],
    ['Region', r?.region ? (REGION_NAMES[r.region] ?? r.region) : 'unknown'],
    ['Ping', `${server.pingMs} ms`],
  ];
  return (
    <div className="flex w-[clamp(320px,40%,440px)] shrink-0 flex-col">
      <Card className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
        <div className="flex items-start gap-3">
          <h2 className="min-w-0 flex-1 text-base font-semibold leading-snug">{server.name}</h2>
          <CloseButton onClick={onClose} size="sm" />
        </div>
        {r && r.modes.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {r.modes.map((m) => (
              <Badge key={m} tone={m === 'vanilla' ? 'good' : m === 'modded' ? 'warn' : 'muted'}>
                {m}
              </Badge>
            ))}
          </div>
        )}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted">{label}</dt>
              <dd className="truncate font-ui text-[13px]">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted">Rust downloads what the server needs by itself. GameHub hands the address to Steam, which starts Rust and connects.</p>
        <Button variant="primary" onClick={onJoin} className="mt-auto">
          <Users className="size-4" aria-hidden />
          Join via Steam
        </Button>
      </Card>
    </div>
  );
}

function Header({ label, k, sort, onSort, align }: { label: string; k: SortKey; sort: Sort; onSort: (k: SortKey) => void; align?: 'right' }) {
  const active = sort.key === k;
  return (
    <button type="button" onClick={() => onSort(k)} className={`flex items-center gap-1.5 hover:text-ink ${align === 'right' ? 'justify-end' : ''} ${active ? 'text-ink' : ''}`}>
      {label}
      <SortArrows active={active} desc={sort.dir === -1} />
    </button>
  );
}

function PingValue({ ms }: { ms: number | null | undefined }) {
  if (ms === undefined) return <span className="text-muted/50">…</span>;
  if (ms === null) return <span className="text-muted">–</span>;
  const tone = ms <= 60 ? 'text-good' : ms <= 120 ? 'text-ink' : ms <= 200 ? 'text-warn' : 'text-bad';
  return <span className={`font-mono text-[13px] tabular-nums ${tone}`}>{ms} ms</span>;
}
