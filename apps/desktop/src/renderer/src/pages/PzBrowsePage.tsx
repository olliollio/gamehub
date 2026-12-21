import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react';
import { Copy, Gauge, Info, MapPin, Package, Play, RefreshCw, RotateCcw, SearchX, Skull, Star, StarOff, Tag, Trash2, TriangleAlert, Users, WifiOff } from 'lucide-react';
import { DEFAULT_PZ_FILTER, isDefaultPzFilter, matchesPzFilter, type PzFilter, type PzServerInfo } from '@gamehub/games';
import type { BrowseList, BrowseServer, SavedServer, ServerDetails, Settings } from '../../../shared/ipc';
import { api } from '../lib/api';
import { locale, msg, t } from '../lib/i18n';
import { getPinFilters, setPinFilters } from '../lib/prefs';
import { REGIONS, ipDataCredit, regionLabel } from '../lib/regions';
import { Badge, Button, Card, Chip, CloseButton, Input, Notice, Spinner, StarIcon } from '../components/ui';
import { Dropdown, type DropdownOption } from '../components/Dropdown';
import { SortArrows } from '../components/SortHeader';
import { SearchBar, type ActiveFilter } from '../components/SearchBar';
import { useHoverGlide } from '../components/HoverGlide';
import { LockMark } from '../components/LockMark';
import { isWhitelistByName } from '../lib/access';
import { ListTabs, type ListTab } from '../components/ListTabs';
import { useSteamFriends } from '../lib/friends';
import { FriendsMark, FriendsNote } from './BrowsePage';
import { showContextMenu } from '../components/ContextMenu';
import { CopyAddress, DiscordButton, NoteField, ServerDescription, TOOL_BUTTON } from '../components/ServerPanel';
import { discordInviteIn } from '../lib/links';
import { OfflinePanel } from '../components/OfflinePanel';
import { daysSince, isFreshWipe, wipeLabel, type WipeInfo } from '../lib/wipe';

/**
 * Project Zomboid server browser, built like the other games' (Olli, 2026-12-18): search with a
 * filter panel and chips, All / Favorites / Played / Friends tabs, a details column that slides in.
 * The list (LauncherDB, else the GameHub service) carries PvE/PvP, vanilla/modded, whitelist and
 * the build; the details ask the server itself (A2S) for its description and mod names. The game
 * downloads a server's mods itself: Join hands the server (and a password) to Steam.
 */

type Scope = 'all' | 'favorites' | 'played' | 'friends';
type SortKey = 'fav' | 'name' | 'mode' | 'mods' | 'wipe' | 'ping' | 'players';
type Sort = { key: SortKey; dir: 1 | -1 };

const PAGE = 150;
const DETAILS_FRESH_MS = 15_000;
const DETAILS_KEEP_MS = 5 * 60_000;
const FLASH_MS = 5_000;
const NO_PING_ANSWER = msg('No answer to the ping. The server may be offline or restarting, or its query port is blocked.');

/** Narrow: name, ping, players. Medium: + PvE/PvP. Wide: + mods and last wipe. */
const GRID =
  'grid grid-cols-[28px_minmax(0,1fr)_64px_80px_28px] items-center gap-2 @lg:grid-cols-[28px_minmax(0,1fr)_64px_64px_80px_28px] @3xl:grid-cols-[28px_minmax(0,4fr)_64px_72px_88px_72px_96px_32px] @3xl:gap-3';
const MEDIUM_UP = 'hidden @lg:block';
const WIDE_ONLY = 'hidden @3xl:block';
const DEFAULT_DIR: Record<SortKey, 1 | -1> = { fav: -1, name: 1, mode: 1, mods: 1, wipe: 1, ping: 1, players: -1 };

const MODES: Array<[PzFilter['mode'], string]> = [
  ['any', msg('PvE + PvP')],
  ['pve', msg('PvE')],
  ['pvp', msg('PvP')],
];
const MOD_KINDS: Array<[PzFilter['mods'], string]> = [
  ['any', msg('Vanilla + modded')],
  ['vanilla', msg('Vanilla')],
  ['modded', msg('Modded')],
];
const PING_LIMITS: Array<[string, string]> = [
  ['0', msg('Any ping')],
  ['50', msg('Ping ≤ 50 ms')],
  ['100', msg('Ping ≤ 100 ms')],
  ['150', msg('Ping ≤ 150 ms')],
  ['250', msg('Ping ≤ 250 ms')],
];
const MIN_PLAYERS: Array<[string, string]> = [
  ['0', msg('Any players')],
  ['1', msg('1+ players')],
  ['5', msg('5+ players')],
  ['10', msg('10+ players')],
  ['20', msg('20+ players')],
];
const modeShort = (info: PzServerInfo | null | undefined): string | null => (info?.pvp == null ? null : info.pvp ? t('PvP') : t('PvE'));

/** "12 mods", "Vanilla" or null when not known. */
function modsShort(info: PzServerInfo | null | undefined): string | null {
  if (info?.modCount != null) return info.modCount === 0 ? t('Vanilla') : t('{n} mods', { n: info.modCount });
  if (info?.modded == null) return null;
  return info.modded ? t('Modded') : t('Vanilla');
}

/** "2026-11-29" from the list → a wipe at local midnight of that day. */
function listedWipe(date: string | null | undefined): WipeInfo | null {
  const m = date?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  return Number.isFinite(at) && at <= Date.now() + 86_400_000 ? { kind: 'date', at } : null;
}

/** Short form for the list column: "today", "3 d", "5 mo". */
function wipeShort(w: WipeInfo | null): string | null {
  if (!w || w.kind !== 'date') return null;
  const days = daysSince(w.at);
  if (days === 0) return t('today');
  return days < 60 ? t('{n} d', { n: days }) : t('{n} mo', { n: Math.round(days / 30) });
}

const key = (s: { host: string; port: number }) => `${s.host}:${s.port}`;

/** Details column on open, close and server change, as in the DayZ browser. */
type SlideFrom = 'above' | 'below' | undefined;
const SLIDE = 40;
const PANEL_SLIDE: Variants = {
  enter: (from: SlideFrom) => (from ? { opacity: 0, x: 0, y: from === 'below' ? SLIDE : -SLIDE } : { opacity: 0, x: SLIDE * 1.5, y: 0 }),
  center: { opacity: 1, x: 0, y: 0, transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] } },
  exit: (from: SlideFrom) => ({
    opacity: 0,
    ...(from ? { x: 0, y: from === 'below' ? -SLIDE : SLIDE } : { x: SLIDE * 1.5, y: 0 }),
    transition: { duration: 0.25, ease: [0.4, 0, 1, 1] },
  }),
};

/** What the list already knows about a server, shown at once while the live query runs. */
function previewOf(s: BrowseServer, ping: number | null | undefined): ServerDetails {
  return {
    host: s.host,
    port: s.port,
    queryPort: s.queryPort,
    name: s.name,
    map: s.map,
    players: s.players,
    maxPlayers: s.maxPlayers,
    queue: s.queue,
    version: s.version,
    passwordProtected: s.passwordProtected ?? false,
    battlEye: false,
    perspective: null,
    gameTime: null,
    mods: [],
    modListIncomplete: false,
    pingMs: ping ?? 0,
    pz: s.pz,
    preview: true,
  };
}

export function PzBrowsePage({ settings, onSettings, active = true }: { settings: Settings; onSettings: (s: Settings) => void; /** On screen (this game chosen, Browse open). */ active?: boolean }) {
  const [list, setList] = useState<BrowseList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [pings, setPings] = useState<Record<string, number | null>>({});
  const [pingRunning, setPingRunning] = useState(false);
  const pingVersion = useRef<number | undefined>(undefined);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<PzFilter>(DEFAULT_PZ_FILTER);
  const [maxPing, setMaxPing] = useState(0);
  const [minPlayers, setMinPlayers] = useState(0);
  const [hideFull, setHideFull] = useState(false);
  const [noPassword, setNoPassword] = useState(false);
  const [freshWipe, setFreshWipe] = useState(false);
  const [scope, setScope] = useState<Scope>('all');
  /** Steam friends playing Project Zomboid (once turned on in Settings), refreshed every half minute. */
  const { friends, friendsOn } = useSteamFriends('pz', settings.showFriends);
  const [sort, setSort] = useState<Sort>({ key: 'players', dir: -1 });
  const [limit, setLimit] = useState(PAGE);
  const [pinFilters, setPinFiltersState] = useState(getPinFilters);
  const set = <K extends keyof PzFilter>(k: K) => (v: PzFilter[K]) => setFilter((f) => ({ ...f, [k]: v }));
  const filtersActive = !isDefaultPzFilter(filter) || maxPing > 0 || minPlayers > 0 || hideFull || noPassword || freshWipe;
  const resetFilters = () => {
    setFilter(DEFAULT_PZ_FILTER);
    setMaxPing(0);
    setMinPlayers(0);
    setHideFull(false);
    setNoPassword(false);
    setFreshWipe(false);
  };

  const [selected, setSelected] = useState<ServerDetails | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const detailsCache = useRef(new Map<string, { details: ServerDetails; at: number }>());
  const wanted = useRef<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);
  const [enterFrom, setEnterFrom] = useState<SlideFrom>(undefined);
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [offline, setOffline] = useState<{ server: SavedServer; error: string } | null>(null);
  const [refreshing, setRefreshing] = useState<Set<string>>(new Set());
  const [unreachable, setUnreachable] = useState<Record<string, string>>({});
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);
  const markReachable = useCallback((address: string, err: string | null) => {
    setUnreachable((prev) => {
      if (err === null) {
        if (!(address in prev)) return prev;
        const { [address]: _gone, ...rest } = prev;
        return rest;
      }
      return { ...prev, [address]: err };
    });
  }, []);
  const rowGlide = useHoverGlide<HTMLDivElement>();
  const reduceMotion = useReducedMotion();

  const pullPings = useCallback(async () => {
    const snap = await api.getPings(pingVersion.current);
    pingVersion.current = snap.version;
    setPingRunning(snap.running);
    if (snap.full) setPings(snap.pings);
    else if (Object.keys(snap.pings).length > 0) setPings((prev) => ({ ...prev, ...snap.pings }));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [result] = await Promise.all([api.listServers('pz'), new Promise<void>((r) => setTimeout(r, 600))]);
    setLoading(false);
    if (!result.ok) return setError(result.error);
    setList(result.value);
    setLoadedAt(Date.now());
    await api.startPingSweep('pz');
    await pullPings();
  }, [pullPings]);

  useEffect(() => {
    void load();
  }, [load]);

  // Pings are shared with DayZ: a sweep that runs for DayZ takes this list in and measures it
  // first, so the page keeps asking while servers are still waiting for their value.
  const waiting = useMemo(() => (list?.servers ?? []).some((s) => pings[s.address] === undefined), [list, pings]);
  useEffect(() => {
    if (!pingRunning && !waiting) return;
    const timer = setInterval(() => void pullPings(), 1000);
    return () => clearInterval(timer);
  }, [pingRunning, waiting, pullPings]);

  const favoriteSet = useMemo(() => new Set(settings.pzFavorites.map(key)), [settings.pzFavorites]);
  const recentSet = useMemo(() => new Set(settings.pzRecent.map(key)), [settings.pzRecent]);
  const pingMatters = maxPing > 0 || sort.key === 'ping';
  const filterPings = pingMatters ? pings : null;

  /** Servers that gave no answer to the ping sweep go to the end once the sweep is done (as in DayZ). */
  const [silent, setSilent] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (pingRunning) return;
    setSilent(new Set(Object.keys(pings).filter((a) => pings[a] === null)));
  }, [pingRunning, waiting]); // eslint-disable-line react-hooks/exhaustive-deps -- only when a sweep ends

  const regionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of list?.servers ?? []) if (s.region) counts.set(s.region, (counts.get(s.region) ?? 0) + 1);
    return counts;
  }, [list]);
  /** Last wipe from the list (LauncherDB reads it from the server's rules). */
  const wipes = useMemo(() => {
    const out = new Map<string, WipeInfo>();
    for (const s of list?.servers ?? []) {
      const w = listedWipe(s.pz?.wipeDate);
      if (w) out.set(s.address, w);
    }
    return out;
  }, [list]);
  /** Builds the servers run, most servers first ("42.13.1"): the game joins only servers on its own build. */
  const versionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of list?.servers ?? []) if (s.version) counts.set(s.version, (counts.get(s.version) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [list]);

  /** Servers that pass search and filters, before the tab is applied. */
  const matching = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = (list?.servers ?? []).filter((s) => {
      if (q && !s.name.toLowerCase().includes(q) && !s.address.includes(q)) return false;
      if (hideFull && s.players >= s.maxPlayers) return false;
      if (noPassword && s.passwordProtected) return false;
      if (freshWipe && !isFreshWipe(wipes.get(s.address) ?? null)) return false;
      if (minPlayers > 0 && s.players < minPlayers) return false;
      if (maxPing > 0) {
        const ms = filterPings?.[s.address];
        if (ms === undefined || ms === null || ms > maxPing) return false;
      }
      return matchesPzFilter({ info: s.pz, region: s.region, version: s.version }, filter);
    });
    const value = (s: BrowseServer): number | string | null => {
      switch (sort.key) {
        case 'fav':
          return favoriteSet.has(s.address) ? 1 : 0;
        case 'name':
          return s.name.toLowerCase();
        case 'mode':
          return s.pz?.pvp == null ? null : s.pz.pvp ? 1 : 0;
        case 'mods':
          return s.pz?.modCount ?? (s.pz?.modded == null ? null : s.pz.modded ? 1 : 0);
        case 'wipe': {
          const w = wipes.get(s.address);
          return w?.kind === 'date' ? -w.at : null;
        }
        case 'ping':
          return filterPings?.[s.address] ?? null;
        default:
          return s.players;
      }
    };
    return rows.sort((a, b) => {
      const da = silent.has(a.address);
      const db = silent.has(b.address);
      if (da !== db) return da ? 1 : -1;
      const va = value(a);
      const vb = value(b);
      if (va === null || vb === null) return va === vb ? b.players - a.players : va === null ? 1 : -1;
      return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir || b.players - a.players;
    });
  }, [list, search, filter, hideFull, noPassword, freshWipe, wipes, minPlayers, maxPing, filterPings, sort, favoriteSet, silent]);

  const filtered = useMemo(
    () =>
      scope === 'all'
        ? matching
        : scope === 'friends'
          ? matching.filter((s) => friendsOn.has(s.address))
          : matching.filter((s) => (scope === 'favorites' ? favoriteSet : recentSet).has(s.address)),
    [matching, scope, favoriteSet, recentSet, friendsOn],
  );
  // Saved servers missing from the list (offline, wiping): greyed out at the end of their tab.
  const unlisted = useMemo(() => {
    if (!list) return { favorites: [], played: [] };
    const listed = new Set(list.servers.map((s) => s.address));
    const q = search.trim().toLowerCase();
    const keep = (s: SavedServer) => !listed.has(key(s)) && (!q || (s.name ?? '').toLowerCase().includes(q) || key(s).includes(q));
    return { favorites: settings.pzFavorites.filter(keep), played: settings.pzRecent.filter(keep) };
  }, [list, search, settings.pzFavorites, settings.pzRecent]);
  const unlistedHere = scope === 'favorites' ? unlisted.favorites : scope === 'played' ? unlisted.played : [];
  const scopeCounts = useMemo(
    () => ({
      favorites: matching.filter((s) => favoriteSet.has(s.address)).length + unlisted.favorites.length,
      played: matching.filter((s) => recentSet.has(s.address)).length + unlisted.played.length,
      friends: friends?.enabled ? friends.playing.length : undefined,
    }),
    [matching, favoriteSet, recentSet, unlisted, friends],
  );
  /** Friends in Project Zomboid whose server is not in the list (main menu, private server, filtered out, or Steam does not say). */
  const friendsElsewhere = useMemo(() => {
    const listed = new Set(filtered.map((s) => s.address));
    return (friends?.playing ?? []).filter((f) => !f.server || !listed.has(f.server));
  }, [friends, filtered]);

  useEffect(() => setLimit(PAGE), [search, filter, hideFull, noPassword, freshWipe, minPlayers, maxPing, scope, sort]);

  // Visible rows are measured first (like the DayZ list).
  const visibleKey = filtered.slice(0, 60).map((s) => s.address).join(',');
  useEffect(() => {
    if (!active || !visibleKey || (!pingRunning && !waiting)) return;
    const timer = setTimeout(() => void api.prioritizePings(filtered.slice(0, limit).map((s) => s.address)), 200);
    return () => clearTimeout(timer);
  }, [active, visibleKey, limit, pingRunning, waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  // Opened or switched to (Olli 2026-12-18): the rows on screen are measured at once, not after
  // a sweep that runs for another game.
  const hasList = list !== null;
  useEffect(() => {
    if (!active || !hasList) return;
    const timer = setTimeout(() => {
      const addresses = filtered.slice(0, 40).map((s) => s.address);
      if (addresses.length) void api.pingVisible('pz', addresses).then(() => pullPings());
    }, 150);
    return () => clearTimeout(timer);
  }, [active, hasList]); // eslint-disable-line react-hooks/exhaustive-deps

  function toggleSort(k: SortKey) {
    setSort((prev) => (prev.key === k ? { key: k, dir: (prev.dir * -1) as 1 | -1 } : { key: k, dir: DEFAULT_DIR[k] }));
  }

  async function toggleFavorite(s: { host: string; port: number; queryPort?: number; name?: string | null }) {
    onSettings(await api.toggleFavorite({ host: s.host, port: s.port, queryPort: s.queryPort, name: s.name ?? undefined }, 'pz'));
  }

  function show(details: ServerDetails) {
    setOffline(null);
    const found = key(details);
    const cur = selectedRef.current;
    if (!cur || key(cur) !== found) {
      const before = cur ? filtered.findIndex((s) => s.address === key(cur)) : -1;
      const after = filtered.findIndex((s) => s.address === found);
      setEnterFrom(before < 0 || after < 0 || before === after ? undefined : after > before ? 'below' : 'above');
    }
    selectedRef.current = details;
    setSelected(details);
  }

  /** Shows the server at once (last answer, else the list's data), then asks it live. */
  async function open(address: string, queryPort?: number, force = false): Promise<ServerDetails | null> {
    wanted.current = address;
    setOpenError(null);
    const cached = detailsCache.current.get(address);
    const age = cached ? Date.now() - cached.at : Infinity;
    if (!force && cached && age < DETAILS_KEEP_MS) {
      show(cached.details);
      if (age < DETAILS_FRESH_MS) return cached.details;
    } else if (!force) {
      const row = list?.servers.find((s) => s.address === address);
      if (row) show(previewOf(row, pings[address]));
      else setOpening(address);
    }
    setUpdating(address);
    const result = await api.queryServer(address, queryPort, 'pz');
    setUpdating((cur) => (cur === address ? null : cur));
    setOpening((cur) => (cur === address ? null : cur));
    if (result.ok) {
      const found = key(result.value);
      detailsCache.current.set(found, { details: result.value, at: Date.now() });
      setPings((prev) => ({ ...prev, [found]: result.value.pingMs }));
      markReachable(found, null);
    }
    const listed = !result.ok && (list?.servers ?? []).some((s) => s.address === address);
    if (listed && !result.ok) markReachable(address, result.error);
    if (wanted.current !== address) return result.ok ? result.value : null;
    if (!result.ok) {
      setSelected((cur) => (cur && key(cur) === address ? { ...cur, preview: false } : cur));
      if (listed) setFlash(address);
      else setOpenError(result.error);
      return null;
    }
    show(result.value);
    return result.value;
  }

  async function openSaved(saved: SavedServer) {
    const address = key(saved);
    wanted.current = address;
    setOpening(address);
    setOpenError(null);
    const result = await api.queryServer(address, saved.queryPort, 'pz');
    setOpening((cur) => (cur === address ? null : cur));
    if (wanted.current !== address) return;
    if (result.ok) {
      setEnterFrom(undefined);
      setOffline(null);
      setPings((prev) => ({ ...prev, [address]: result.value.pingMs }));
      setSelected(result.value);
    } else {
      setSelected(null);
      setOffline({ server: saved, error: result.error });
    }
  }

  async function refreshOne(s: BrowseServer, byClick = false) {
    setRefreshing((prev) => new Set(prev).add(s.address));
    const pingDone = api.pingServer(s.address, s.queryPort).then((ping) => {
      setPings((prev) => ({ ...prev, [s.address]: ping }));
      if (ping !== null) setSelected((cur) => (cur && key(cur) === s.address ? { ...cur, pingMs: ping } : cur));
    });
    const result = await api.refreshServer(s.address, s.queryPort, 'pz');
    if (result.ok) {
      const server = result.value;
      setList((prev) => (prev ? { ...prev, servers: prev.servers.map((x) => (x.address === server.address ? server : x)) } : prev));
      setSelected((cur) => (cur && key(cur) === server.address ? { ...cur, players: server.players, maxPlayers: server.maxPlayers } : cur));
    }
    markReachable(s.address, result.ok ? null : result.error);
    if (!result.ok && byClick) setFlash(s.address);
    await pingDone;
    setRefreshing((prev) => {
      const next = new Set(prev);
      next.delete(s.address);
      return next;
    });
  }

  /** Server to join as soon as its details are open (right-click "Join server"). */
  const [autoJoin, setAutoJoin] = useState<string | null>(null);

  function serverMenu(e: ReactMouseEvent, s: BrowseServer) {
    const favorite = favoriteSet.has(s.address);
    showContextMenu(e, [
      { label: t('Join server'), icon: Play, onSelect: () => void open(s.address, s.queryPort).then((ok) => ok && setAutoJoin(s.address)) },
      { label: t('Show details'), icon: Info, onSelect: () => void open(s.address, s.queryPort) },
      'separator',
      { label: favorite ? t('Remove from favorites') : t('Add to favorites'), icon: favorite ? StarOff : Star, onSelect: () => void toggleFavorite(s) },
      { label: t('Copy address'), icon: Copy, onSelect: () => void navigator.clipboard.writeText(s.address) },
    ]);
  }

  const shown = selected ? key(selected) : offline ? key(offline.server) : null;

  function refreshRow(s: BrowseServer) {
    if ((selected || offline) && shown !== s.address) void open(s.address, s.queryPort);
    void refreshOne(s, true);
  }

  const latest = useRef({ open, serverMenu, toggleFavorite, refreshRow });
  latest.current = { open, serverMenu, toggleFavorite, refreshRow };
  const rowActions = useMemo<RowActions>(
    () => ({
      open: (s) => void latest.current.open(s.address, s.queryPort),
      menu: (e, s) => latest.current.serverMenu(e, s),
      favorite: (s) => void latest.current.toggleFavorite(s),
      refresh: (s) => latest.current.refreshRow(s),
    }),
    [],
  );

  const label = (pairs: Array<[string, string]>, v: string) => t(pairs.find(([k]) => k === v)?.[1] ?? v);
  const activeFilters: ActiveFilter[] = [
    filter.mode !== 'any' && { key: 'mode', label: label(MODES, filter.mode), clear: () => set('mode')('any') },
    filter.mods !== 'any' && { key: 'mods', label: label(MOD_KINDS, filter.mods), clear: () => set('mods')('any') },
    filter.access !== 'any' && { key: 'access', label: t('No whitelist'), clear: () => set('access')('any') },
    filter.version !== 'any' && { key: 'version', label: t('Build {v}', { v: filter.version }), clear: () => set('version')('any') },
    filter.region !== 'any' && { key: 'region', label: regionLabel(filter.region), clear: () => set('region')('any') },
    maxPing !== 0 && { key: 'ping', label: label(PING_LIMITS, String(maxPing)), clear: () => setMaxPing(0) },
    minPlayers !== 0 && { key: 'players', label: label(MIN_PLAYERS, String(minPlayers)), clear: () => setMinPlayers(0) },
    freshWipe && { key: 'wipe', label: t('Fresh wipe'), clear: () => setFreshWipe(false) },
    hideFull && { key: 'full', label: t('Not full'), clear: () => setHideFull(false) },
    noPassword && { key: 'password', label: t('No password'), clear: () => setNoPassword(false) },
  ].filter((f): f is ActiveFilter => !!f);

  const filterControls = (
    <div className="flex flex-col gap-filter-gap">
      <div className={`flex flex-wrap items-center gap-2 ${pinFilters ? '' : 'pr-9'}`}>
        <Dropdown label={t('Mode')} icon={Skull} className="min-w-40 max-w-72" value={filter.mode} onChange={set('mode')} options={opts(MODES)} />
        <Dropdown label={t('Mods')} icon={Package} className="min-w-44 max-w-72" value={filter.mods} onChange={set('mods')} options={opts(MOD_KINDS)} />
        <Dropdown
          label={t('Build')}
          icon={Tag}
          className="min-w-40 max-w-72"
          value={filter.version}
          onChange={set('version')}
          options={[{ value: 'any', label: t('Any build') }, ...versionCounts.map(([v, n]) => ({ value: v, label: v, meta: n.toLocaleString(locale()) }))]}
        />
        <Dropdown
          label={t('Region')}
          icon={MapPin}
          className="min-w-40 max-w-72"
          value={filter.region}
          onChange={set('region')}
          options={[
            { value: 'any', label: t('Any region') },
            ...REGIONS.filter((r) => regionCounts.has(r.id)).map((r) => ({ value: r.id, label: t(r.label), meta: (regionCounts.get(r.id) ?? 0).toLocaleString(locale()) })),
          ]}
          footer={
            <button type="button" className="hover:text-accent" onClick={() => void api.openIpDataCredit('gamehub')}>
              {ipDataCredit('gamehub')}
            </button>
          }
        />
        <Dropdown label={t('Ping')} icon={Gauge} className="min-w-40 max-w-72" value={String(maxPing)} onChange={(v) => setMaxPing(Number(v))} options={opts(PING_LIMITS)} />
        <Dropdown label={t('Players')} icon={Users} className="min-w-40 max-w-72" value={String(minPlayers)} onChange={(v) => setMinPlayers(Number(v))} options={opts(MIN_PLAYERS)} />
      </div>
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        <Chip label={t('PvE')} title={t('Players cannot kill each other')} checked={filter.mode === 'pve'} onChange={(on) => set('mode')(on ? 'pve' : 'any')} />
        <Chip label={t('PvP')} title={t('Players can kill each other')} checked={filter.mode === 'pvp'} onChange={(on) => set('mode')(on ? 'pvp' : 'any')} />
        <Chip label={t('Vanilla')} title={t('Servers without Workshop mods')} checked={filter.mods === 'vanilla'} onChange={(on) => set('mods')(on ? 'vanilla' : 'any')} />
        <Chip label={t('No whitelist')} title={t('Hide servers where only players with an account on the server get in')} checked={filter.access === 'open'} onChange={(on) => set('access')(on ? 'open' : 'any')} />
        <Chip label={t('Fresh wipe')} title={t('Wiped within the last 7 days')} checked={freshWipe} onChange={setFreshWipe} />
        <Chip label={t('Not full')} title={t('Hide servers with no free slot')} checked={hideFull} onChange={setHideFull} />
        <Chip label={t('No password')} title={t('Hide servers that need a password')} checked={noPassword} onChange={setNoPassword} />
        {filtersActive && (
          <Button variant="secondary" className="ml-auto" onClick={resetFilters} title={t('Set all filters back to their defaults')}>
            <Trash2 className="size-4" aria-hidden />
            {t('Clear all')}
          </Button>
        )}
      </div>
    </div>
  );

  const totalPlayers = useMemo(() => (list?.servers ?? []).reduce((sum, s) => sum + s.players, 0), [list]);
  const tabs: ListTab<Scope>[] = [
    { id: 'all', label: t('All servers'), title: t('Every server') },
    { id: 'favorites', label: t('Favorites'), count: scopeCounts.favorites, title: t('Only your favorite servers') },
    { id: 'played', label: t('Played'), count: scopeCounts.played, title: t('Servers you joined before') },
    { id: 'friends', label: t('Friends'), count: scopeCounts.friends, title: t('Servers your Steam friends play on right now') },
  ];
  const listedRow = selected ? list?.servers.find((s) => s.address === key(selected)) : undefined;

  return (
    <div className="flex h-full flex-col gap-4 p-5">
      <SearchBar
        value={search}
        onChange={setSearch}
        activeFilters={activeFilters}
        onClearAll={resetFilters}
        filters={filterControls}
        pinned={pinFilters}
        onPinnedChange={(on) => {
          setPinFilters(on);
          setPinFiltersState(on);
        }}
        actions={
          <button
            type="button"
            onClick={load}
            disabled={loading}
            title={t('Reload server list')}
            aria-label={t('Reload server list')}
            className="flex w-14 shrink-0 items-center justify-center rounded-md bg-panel text-muted transition-colors hover:bg-chip-on hover:text-chip-text-on disabled:opacity-50"
          >
            {loading ? <Spinner /> : <RefreshCw className="size-[18px]" strokeWidth={2.2} aria-hidden />}
          </button>
        }
      />
      {error && <Notice tone="bad">{t(error)}</Notice>}
      {openError && <Notice tone="bad">{t(openError)}</Notice>}

      <div className="mt-3 flex min-h-0 flex-1 flex-col">
        <div className="flex items-end gap-4 font-ui text-[11px] uppercase tracking-wide text-muted">
          <ListTabs tabs={tabs} value={scope} onChange={setScope} label={t('Which servers')} />
          {list && (
            <span className="ml-auto shrink-[100] pb-2 text-right">
              {t('{n} servers', { n: filtered.length })}
              <span className="max-2xl:hidden"> · {t('{n} players online', { n: totalPlayers })}</span>
              {loadedAt && (
                <span className="max-2xl:hidden">{` · ${t('updated {time}', { time: new Date(loadedAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })}`}</span>
              )}
            </span>
          )}
        </div>
        <div className="@container/cols relative flex min-h-0 flex-1 gap-5">
          <div className="@container flex min-w-0 flex-1 flex-col">
            <Card className={`flex min-h-0 flex-1 flex-col overflow-hidden ${scope === 'all' ? 'rounded-tl-none' : ''}`}>
              <div className={`${GRID} h-list-head shrink-0 overflow-hidden border-b border-line px-4 font-ui text-[13px] text-muted [scrollbar-gutter:stable]`}>
                <SortHeader label={<StarIcon />} title={t('Favorites first')} k="fav" sort={sort} onSort={toggleSort} hideArrows />
                <SortHeader label={t('Name')} k="name" sort={sort} onSort={toggleSort} />
                <span className="hidden justify-end @lg:flex">
                  <SortHeader label={t('Mode')} title={t('PvE: players cannot kill each other. PvP: they can.')} k="mode" sort={sort} onSort={toggleSort} align="right" />
                </span>
                <span className="hidden justify-end @3xl:flex">
                  <SortHeader label={t('Mods')} title={t('Workshop mods on the server. The game downloads them itself when you join.')} k="mods" sort={sort} onSort={toggleSort} align="right" />
                </span>
                <span className="hidden justify-end @3xl:flex">
                  <SortHeader label={t('Wipe')} title={t('Last wipe, where the server tells it')} k="wipe" sort={sort} onSort={toggleSort} align="right" />
                </span>
                <SortHeader label={t('Ping')} k="ping" sort={sort} onSort={toggleSort} align="right" />
                <SortHeader label={t('Players')} k="players" sort={sort} onSort={toggleSort} align="right" />
                <span />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
                {scope === 'friends' && <FriendsNote game="Project Zomboid" view={friends} elsewhere={friendsElsewhere} onEnable={async () => onSettings(await api.updateSettings({ showFriends: true }))} />}
                {!list ? (
                  <div className="flex items-center gap-2 p-5 text-muted">{loading ? <><Spinner /> {t('Loading servers…')}</> : t('No server list.')}</div>
                ) : scope === 'friends' && filtered.length === 0 ? null : filtered.length === 0 && unlistedHere.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 px-5 py-16 text-center">
                    <SearchX className="size-8 text-muted/60" aria-hidden />
                    <div className="text-ink">
                      {search.trim() || filtersActive
                        ? t('No servers match your filters.')
                        : scope === 'favorites'
                          ? t('No favorites yet. Click the star next to a server to add it.')
                          : scope === 'played'
                            ? t('Servers you join through GameHub show up here.')
                            : t('The server list is empty.')}
                    </div>
                    {(search.trim() || filtersActive) && (
                      <div className="flex flex-wrap justify-center gap-2">
                        {filtersActive && (
                          <Button variant="primary" onClick={resetFilters}>
                            <RotateCcw className="size-4" aria-hidden />
                            {t('Reset filter')}
                          </Button>
                        )}
                        {search.trim() && <Button onClick={() => setSearch('')}>{t('Clear search')}</Button>}
                      </div>
                    )}
                  </div>
                ) : (
                  <div ref={rowGlide.ref} {...rowGlide.handlers} className="relative">
                    {rowGlide.highlight}
                    <ul>
                      {filtered.slice(0, limit).map((s) => (
                        <PzRow
                          key={s.address}
                          server={s}
                          wipe={wipes.get(s.address)}
                          ping={pings[s.address]}
                          favorite={favoriteSet.has(s.address)}
                          active={shown === s.address}
                          opening={opening === s.address}
                          refreshing={refreshing.has(s.address)}
                          note={settings.notes[s.address]}
                          friends={friendsOn.get(s.address)}
                          unreachable={unreachable[s.address] ?? (pings[s.address] === null ? NO_PING_ANSWER : undefined)}
                          flash={flash === s.address}
                          actions={rowActions}
                        />
                      ))}
                      {unlistedHere.map((s) => (
                        <UnlistedRow
                          key={key(s)}
                          server={s}
                          active={shown === key(s)}
                          busy={opening === key(s)}
                          favorite={favoriteSet.has(key(s))}
                          onToggleFavorite={() => void toggleFavorite(s)}
                          onOpen={() => void openSaved(s)}
                        />
                      ))}
                    </ul>
                  </div>
                )}
                {filtered.length > limit && (
                  <div className="p-3 text-center">
                    <Button variant="ghost" onClick={() => setLimit((l) => l + PAGE)}>
                      {t('Show more ({n} left)', { n: filtered.length - limit })}
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          </div>
          <AnimatePresence mode="wait" initial={false} custom={enterFrom}>
            {(selected || offline) && (
              <motion.div
                key={shown}
                custom={enterFrom}
                variants={reduceMotion ? undefined : PANEL_SLIDE}
                initial="enter"
                animate="center"
                exit="exit"
                className="absolute inset-y-0 right-0 z-20 flex w-[min(26rem,92%)] flex-col rounded-box shadow-(--shadow-overlay) @5xl/cols:static @5xl/cols:w-[clamp(360px,45%,480px)] @5xl/cols:shrink-0 @5xl/cols:shadow-none"
              >
                {selected ? (
                  <PzPanel
                    server={selected}
                    wipe={listedWipe(selected.pz?.wipeDate) ?? wipes.get(key(selected))}
                    isFavorite={favoriteSet.has(key(selected))}
                    onToggleFavorite={() => void toggleFavorite(selected)}
                    onRefresh={() => {
                      void open(key(selected), selected.queryPort, true);
                      if (listedRow) void refreshOne(listedRow);
                    }}
                    updating={updating === key(selected)}
                    unreachable={unreachable[key(selected)]}
                    autoJoin={autoJoin === key(selected)}
                    onAutoJoin={() => setAutoJoin(null)}
                    onJoined={async () => onSettings(await api.getSettings())}
                    note={settings.notes[key(selected)] ?? ''}
                    onSaveNote={async (text) => onSettings(await api.setServerNote(key(selected), text))}
                    friends={friendsOn.get(key(selected))}
                    region={listedRow?.region}
                    onClose={() => {
                      setEnterFrom(undefined);
                      wanted.current = null;
                      setSelected(null);
                    }}
                  />
                ) : offline ? (
                  <OfflinePanel
                    server={offline.server}
                    error={offline.error}
                    busy={opening === key(offline.server)}
                    isFavorite={favoriteSet.has(key(offline.server))}
                    isRecent={recentSet.has(key(offline.server))}
                    onRetry={() => void openSaved(offline.server)}
                    onToggleFavorite={() => void toggleFavorite(offline.server)}
                    onRemoveRecent={async () => {
                      onSettings(await api.removeRecent(key(offline.server), 'pz'));
                      setOffline(null);
                    }}
                    note={settings.notes[key(offline.server)] ?? ''}
                    onSaveNote={async (text) => onSettings(await api.setServerNote(key(offline.server), text))}
                    onClose={() => {
                      setEnterFrom(undefined);
                      setOffline(null);
                    }}
                  />
                ) : null}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

interface RowActions {
  open: (s: BrowseServer) => void;
  menu: (e: ReactMouseEvent, s: BrowseServer) => void;
  favorite: (s: BrowseServer) => void;
  refresh: (s: BrowseServer) => void;
}

/** One server row; memoised so ping updates only re-render the rows whose values changed. */
const PzRow = memo(function PzRow({
  server: s,
  wipe,
  ping,
  favorite,
  active,
  opening,
  refreshing,
  note,
  friends,
  unreachable,
  flash,
  actions,
}: {
  server: BrowseServer;
  wipe: WipeInfo | undefined;
  ping: number | null | undefined;
  favorite: boolean;
  active: boolean;
  opening: boolean;
  refreshing: boolean;
  note: string | undefined;
  /** Names of Steam friends on this server. */
  friends: string[] | undefined;
  unreachable: string | undefined;
  flash: boolean;
  actions: RowActions;
}) {
  const reduceMotion = useReducedMotion();
  const r = s.pz;
  const fresh = isFreshWipe(wipe ?? null);
  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        data-glide
        onClick={() => actions.open(s)}
        onContextMenu={(e) => actions.menu(e, s)}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && actions.open(s)}
        className={`${GRID} group relative w-full cursor-pointer border-b border-line/60 px-4 py-2 text-left text-sm outline-none focus-visible:bg-panel-2 ${
          active ? 'bg-panel-2 shadow-[inset_3px_0_0_var(--color-accent)]' : ''
        }`}
      >
        <AnimatePresence>
          {flash && unreachable && (
            <motion.span
              role="status"
              initial={reduceMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reduceMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 bg-bg/90 px-4 text-sm text-bad"
            >
              <WifiOff className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{t(unreachable)}</span>
            </motion.span>
          )}
        </AnimatePresence>
        <button
          type="button"
          title={favorite ? t('Remove from favorites') : t('Add to favorites')}
          onClick={(e) => {
            e.stopPropagation();
            actions.favorite(s);
          }}
          className={`flex h-7 w-7 items-center justify-center rounded hover:bg-bg/60 ${favorite ? 'text-accent' : 'text-muted/40 hover:text-muted'}`}
        >
          <StarIcon />
        </button>
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            {opening && <Spinner />}
            {unreachable && !opening && (
              <span className="shrink-0 text-bad" title={`${t(unreachable)} ${t('Click or refresh to try again.')}`}>
                <WifiOff className="size-3.5" aria-label={t('Did not answer')} />
              </span>
            )}
            <span className={`truncate ${unreachable ? 'text-muted' : ''}`} title={s.name}>
              {s.name}
            </span>
            <LockMark name={s.name} password={s.passwordProtected} whitelist={r?.whitelist} />
            {note && (
              <span className="shrink-0 text-xs text-accent" title={t('Your note: {note}', { note })}>
                ✎
              </span>
            )}
            {friends && <FriendsMark names={friends} />}
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted">
            <span className="font-mono">{s.address}</span>
            {s.region ? ` · ${regionLabel(s.region)}` : ''}
            {s.map ? ` · ${s.map}` : ''}
            {s.version ? ` · ${s.version}` : ''}
            {r?.whitelist ? ` · ${t('Whitelist')}` : ''}
            {/* Narrow list without the mode column: PvE/PvP stays in this line. */}
            {modeShort(r) ? <span className="@lg:hidden"> · {modeShort(r)}</span> : null}
          </span>
        </span>
        <span className={`text-right font-mono text-[13px] ${MEDIUM_UP} ${r?.pvp ? 'text-warn' : ''}`}>{modeShort(r) ?? '–'}</span>
        <span className={`text-right font-mono text-[13px] tabular-nums ${WIDE_ONLY}`}>{modsShort(r) ?? '–'}</span>
        <span className={`text-right font-mono text-[13px] tabular-nums ${WIDE_ONLY} ${fresh ? 'text-good' : 'text-muted'}`} title={wipe ? wipeLabel(wipe) : undefined}>
          {wipeShort(wipe ?? null) ?? '–'}
        </span>
        <span className="text-right">
          <PingValue ms={ping} />
        </span>
        <span className="text-right font-mono text-[13px] tabular-nums">
          {s.players}/{s.maxPlayers}
          <FillBar players={s.players} max={s.maxPlayers} />
        </span>
        <button
          type="button"
          title={t('Refresh this server')}
          disabled={refreshing}
          onClick={(e) => {
            e.stopPropagation();
            actions.refresh(s);
          }}
          className="flex h-7 w-7 items-center justify-center rounded text-muted opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 hover:bg-bg/60 hover:text-accent focus-visible:opacity-100 disabled:text-accent disabled:opacity-100"
        >
          <RefreshCw className={`size-[15px] ${refreshing ? 'animate-spin' : ''}`} strokeWidth={2.2} aria-hidden />
        </button>
      </div>
    </li>
  );
});

/** A favorite or played server that is not in the list right now: greyed out at the end of its tab. */
function UnlistedRow({ server: s, active, busy, favorite, onToggleFavorite, onOpen }: { server: SavedServer; active: boolean; busy: boolean; favorite: boolean; onToggleFavorite: () => void; onOpen: () => void }) {
  const address = key(s);
  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        data-glide
        onClick={onOpen}
        onContextMenu={(e) =>
          showContextMenu(e, [
            { label: t('Show details'), icon: Info, onSelect: onOpen },
            'separator',
            { label: favorite ? t('Remove from favorites') : t('Add to favorites'), icon: favorite ? StarOff : Star, onSelect: onToggleFavorite },
            { label: t('Copy address'), icon: Copy, onSelect: () => void navigator.clipboard.writeText(address) },
          ])
        }
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpen()}
        title={t('Not in the server list right now (offline?). Click to ask the server directly.')}
        className={`${GRID} relative w-full cursor-pointer border-b border-line/60 px-4 py-2 text-left text-sm outline-none focus-visible:bg-panel-2 ${
          active ? 'bg-panel-2 shadow-[inset_3px_0_0_var(--color-accent)]' : ''
        }`}
      >
        <button
          type="button"
          title={favorite ? t('Remove from favorites') : t('Add to favorites')}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite();
          }}
          className={`flex h-7 w-7 items-center justify-center rounded hover:bg-bg/60 ${favorite ? 'text-accent/50' : 'text-muted/30 hover:text-muted'}`}
        >
          <StarIcon />
        </button>
        <span className="min-w-0 opacity-50">
          <span className="flex items-center gap-2">
            {busy && <Spinner />}
            <span className="truncate" title={s.name ?? address}>
              {s.name ?? address}
            </span>
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted">
            <span className="font-mono">{address}</span> · {t('offline?')}
          </span>
        </span>
        <span className={`text-right text-muted/50 ${MEDIUM_UP}`}>–</span>
        <span className={`text-right text-muted/50 ${WIDE_ONLY}`}>–</span>
        <span className={`text-right ${WIDE_ONLY}`}>
          <Badge>{t('Not listed')}</Badge>
        </span>
        <span className="text-right text-muted/50">–</span>
        <span className="text-right font-mono text-[13px] text-muted/50">–</span>
        <span />
      </div>
    </li>
  );
}

/** Details column of a Project Zomboid server: same build as DayZ's, with the server's description and mod names. */
function PzPanel({
  server,
  wipe,
  isFavorite,
  onToggleFavorite,
  onRefresh,
  updating,
  unreachable,
  autoJoin,
  onAutoJoin,
  onJoined,
  note,
  onSaveNote,
  friends,
  onClose,
  region,
}: {
  region: string | null | undefined;
  wipe: WipeInfo | undefined;
  server: ServerDetails;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onRefresh: () => void;
  updating: boolean;
  unreachable: string | undefined;
  autoJoin: boolean;
  onAutoJoin: () => void;
  onJoined: () => void;
  note: string;
  onSaveNote: (text: string) => void;
  /** Names of Steam friends on this server. */
  friends: string[] | undefined;
  onClose: () => void;
}) {
  const r = server.pz;
  const fromText = discordInviteIn(r?.description);
  const discord = server.discord ?? (fromText ? { code: fromText, name: null } : null);
  const address = key(server);
  const [joining, setJoining] = useState(false);
  const [password, setPassword] = useState('');
  const [showMods, setShowMods] = useState(false);
  const [message, setMessage] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  useEffect(() => {
    setMessage(null);
    setPassword('');
    setShowMods(false);
  }, [address]);

  async function join() {
    setJoining(true);
    setMessage(null);
    const result = await api.joinServer(
      { host: server.host, port: server.port, queryPort: server.queryPort, name: server.name, modIds: [], password: server.passwordProtected && password ? password : undefined },
      'pz',
    );
    setJoining(false);
    if (!result.ok) return setMessage({ tone: 'bad', text: t(result.error) });
    setMessage({ tone: 'good', text: t('Steam is starting Project Zomboid and connecting to the server.') });
    onJoined();
  }

  // Right-click "Join server": joins once the details are open.
  useEffect(() => {
    if (!autoJoin) return;
    onAutoJoin();
    void join();
  }, [autoJoin]); // eslint-disable-line react-hooks/exhaustive-deps

  const unknown = t('unknown');
  // The game's own flag, else the server name ("Whitelist", "WL"), as the lock in the list.
  const whitelist = r?.whitelist ?? (isWhitelistByName(server.name) ? true : null);
  const mods = r?.mods ?? [];
  const facts: Array<[string, ReactNode, string?]> = [
    [t('Mode'), r?.pvp == null ? unknown : r.pvp ? t('PvP: players can kill each other') : t('PvE: players cannot kill each other')],
    [t('Mods'), modsShort(r) ?? unknown, t('Workshop mods on the server. The game downloads them itself when you join.')],
    [t('Access'), accessLabel(whitelist, server.passwordProtected) ?? unknown, t('Whitelist: only players with an account on the server')],
    [t('Wipe'), wipe ? wipeLabel(wipe) : unknown],
    [t('Map'), server.map || unknown],
    [t('Build'), server.version || unknown, t('Project Zomboid joins only servers on the same build as the game. Steam → Project Zomboid → Properties → Betas picks the build.')],
  ];

  return (
    <Card className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <header className="border-b border-line">
          <div className="flex h-list-head items-center gap-1.5 border-b border-line px-3.5">
            <button
              type="button"
              onClick={onToggleFavorite}
              title={isFavorite ? t('Remove from favorites') : t('Add to favorites')}
              aria-label={isFavorite ? t('Remove from favorites') : t('Add to favorites')}
              aria-pressed={isFavorite}
              className={`${TOOL_BUTTON} ${isFavorite ? 'bg-close-hover text-close-text-hover' : 'bg-close text-close-text'}`}
            >
              <StarIcon />
            </button>
            <button
              type="button"
              onClick={onRefresh}
              title={updating ? t('Asking the server for fresh details…') : t('Refresh')}
              aria-label={updating ? t('Updating') : t('Refresh')}
              aria-busy={updating}
              className={`${TOOL_BUTTON} bg-close text-close-text`}
            >
              <RefreshCw className={`size-4 ${updating ? 'animate-spin text-accent' : ''}`} aria-hidden />
            </button>
            <CloseButton onClick={onClose} className="ml-auto" />
          </div>
          <div className="px-5 pt-4 pb-5">
            <h2 className="line-clamp-3 font-display text-lg leading-snug font-semibold break-words" title={server.name}>
              {server.name}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
              <CopyAddress address={address} />
              <Badge tone={server.players >= server.maxPlayers ? 'warn' : 'muted'}>
                {t('{players}/{max} players', { players: server.players, max: server.maxPlayers })}
                {server.queue ? ` · ${t('{n} in queue', { n: server.queue })}` : ''}
              </Badge>
              <Badge>{server.pingMs > 0 || !server.preview ? server.pingMs : '…'} ms</Badge>
              {friends?.length ? (
                <Badge tone="accent" title={t('Friends here: {names}', { names: friends.join(', ') })}>
                  <Users className="mr-1 size-3" aria-hidden />
                  {friends.length === 1 ? friends[0] : t('{n} friends', { n: friends.length })}
                </Badge>
              ) : null}
              {region && <Badge title={`${t('Server region, going by its IP address')} · ${ipDataCredit('gamehub')}`}>{regionLabel(region)}</Badge>}
              {r?.pvp != null && <Badge tone={r.pvp ? 'warn' : 'good'}>{modeShort(r)}</Badge>}
              {whitelist && <Badge tone="warn" title={r?.whitelist ? undefined : t('Whitelist (going by the server name)')}>{t('Whitelist')}</Badge>}
              {isFreshWipe(wipe ?? null) && <Badge tone="accent">{t('Fresh wipe')}</Badge>}
              {server.passwordProtected && <Badge tone="warn">{t('Password')}</Badge>}
            </div>
          </div>
        </header>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2.5 p-5 text-sm">
          {facts.map(([name, value, help]) => (
            <div key={name} className="contents">
              <dt className="text-muted" title={help}>
                {name}
              </dt>
              <dd className="truncate font-mono text-[13px]">{value}</dd>
            </div>
          ))}
        </dl>
        <ServerDescription text={r?.description} />
        {mods.length > 0 && (
          <div className="border-t border-line px-5 py-4 text-sm">
            <button type="button" className="flex w-full items-center justify-between text-left hover:text-accent" aria-expanded={showMods} onClick={() => setShowMods((v) => !v)}>
              <span className="font-semibold">{t('Mods ({n})', { n: mods.length })}</span>
              <span className="text-xs text-muted">{showMods ? t('Hide') : t('Show')}</span>
            </button>
            {showMods && (
              <ul className="mt-2 space-y-1 font-mono text-[13px] text-muted select-text">
                {mods.map((m, i) => (
                  <li key={`${m}-${i}`} className="truncate" title={m}>
                    {m}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="border-t border-line px-5 py-4">
          <NoteField note={note} onSave={onSaveNote} collapsible />
        </div>
      </div>
      <footer className="shrink-0 space-y-3 border-t border-line p-5">
        <p className="text-xs text-muted">{t('Project Zomboid downloads the server\'s mods itself. GameHub hands the address to Steam, which starts the game and connects.')}</p>
        {r?.whitelist && (
          <Notice tone="warn">
            <TriangleAlert className="mr-1 inline size-4 align-[-3px]" aria-hidden />
            {t('Whitelist server: you need an account from the server team (usually through their Discord) before you can get in.')}
          </Notice>
        )}
        {server.passwordProtected && <Input type="password" placeholder={t('Server password')} value={password} onChange={(e) => setPassword(e.target.value)} />}
        {unreachable && !updating && <Notice tone="warn">{t(unreachable)} {t('These details may be out of date, and joining may fail. Refresh to try again.')}</Notice>}
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        <div className="flex gap-2">
          <Button variant="primary" className="flex-1 whitespace-nowrap" disabled={joining} onClick={() => void join()}>
            {joining ? <Spinner /> : <Play className="size-4" aria-hidden />}
            {t('Join server')}
          </Button>
          {/* The server's Discord, right of Join, as for DayZ; else the first invite in its description (Olli, 2026-12-19). */}
          {discord && <DiscordButton code={discord.code} name={discord.name} />}
        </div>
      </footer>
    </Card>
  );
}

function SortHeader({ label, title, k, sort, onSort, align, hideArrows }: { label: ReactNode; title?: string; k: SortKey; sort: Sort; onSort: (k: SortKey) => void; align?: 'right'; hideArrows?: boolean }) {
  const active = sort.key === k;
  return (
    <button
      type="button"
      onClick={() => onSort(k)}
      title={title}
      className={`flex items-center gap-1.5 whitespace-nowrap hover:text-ink ${align === 'right' ? 'justify-end' : ''} ${hideArrows ? 'h-7 w-7 justify-center' : ''} ${active ? 'text-ink' : ''}`}
    >
      {label}
      {!hideArrows && <SortArrows active={active} desc={sort.dir === -1} />}
    </button>
  );
}

function PingValue({ ms }: { ms: number | null | undefined }) {
  if (ms === undefined) return <span className="text-muted/50">…</span>;
  if (ms === null) return <span className="text-muted">–</span>;
  const tone = ms <= 60 ? 'text-good' : ms <= 120 ? 'text-ink' : ms <= 200 ? 'text-warn' : 'text-bad';
  return <span className={`font-mono text-[13px] tabular-nums ${tone}`}>{ms} ms</span>;
}

/** Thin bar under the player count: how full the server is (as in the DayZ list). */
function FillBar({ players, max }: { players: number; max: number }) {
  if (max <= 0) return null;
  const share = Math.min(1, players / max);
  const tone = share >= 1 ? 'bg-bad' : share >= 0.9 ? 'bg-warn' : 'bg-accent/70';
  return (
    <span className="mt-1 ml-auto block h-1 w-full max-w-16 overflow-hidden rounded-full bg-line" aria-hidden>
      <span className={`block h-full rounded-full ${tone}`} style={{ width: `${Math.max(share * 100, players > 0 ? 4 : 0)}%` }} />
    </span>
  );
}

function opts<V extends string>(pairs: Array<[V, string]>): Array<DropdownOption<V>> {
  return pairs.map(([value, label]) => ({ value, label: t(label) }));
}

/** Who gets in: whitelist and/or password; "open to everyone" only when neither applies; null when unknown. */
function accessLabel(whitelist: boolean | null, password: boolean | undefined): string | null {
  if (whitelist && password) return t('Whitelist and password');
  if (whitelist) return t('Whitelist');
  if (password) return t('Password');
  return whitelist === false ? t('Open to everyone') : null;
}
