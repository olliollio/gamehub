import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { Copy, Info, Play, Share2, Star, StarOff } from 'lucide-react';
import type { BrowseList, BrowseServer, GameId, SavedServer, ServerDetails, Settings } from '../../../shared/ipc';
import { api } from './api';
import { t } from './i18n';
import { getPinFilters, setPinFilters } from './prefs';
import { DEFAULT_MAX_PING, useSavedFilter } from './saved-filters';
import { useSteamFriends } from './friends';
import { byLastPlayed } from './last-played';
import { NEXUS_EDITION } from './edition';
import { searchFor } from './search';
import { latestRows, useRowLimit } from './useRowLimit';
import { showContextMenu } from '../components/ContextMenu';
import { slotNoticeTestItem, slotWatchMenuItem } from '../components/SlotAlerts';
import { OPEN_SERVER_EVENT, takePendingOpen } from './server-downloads';
import { linkedFirst, useLinkedServer } from './useLinkedServer';

/**
 * Everything the server browsers of Rust, 7 Days to Die, SCUM, Project Zomboid and ARK share
 * (2026-12-21): the list and its pings, search, the filters every game has (ping, players, not
 * full, no password), tabs, sorting, favorites, the details column with its cache, refresh, the
 * right-click menu and Direct connect. A game page adds its own filters (`matches`), sort columns
 * (`sortValue`), row and details column; the look comes from components/GameBrowser.tsx.
 */

export type Scope = 'all' | 'favorites' | 'played' | 'friends' | 'direct';
export type SlideFrom = 'above' | 'below' | undefined;
/** Sort columns every list has; a game adds its own. */
export type CommonSortKey = 'fav' | 'name' | 'played' | 'ping' | 'players';
export type Sort<K extends string> = { key: K | CommonSortKey; dir: 1 | -1 };
export type SortValue = number | string | null;

export const key = (s: { host: string; port: number }) => `${s.host}:${s.port}`;

const DETAILS_FRESH_MS = 15_000;
const DETAILS_KEEP_MS = 5 * 60_000;
const FLASH_MS = 5_000;

/** What the list already knows about a server, shown at once while the live query runs. */
export function previewOf(s: BrowseServer, ping: number | null | undefined): ServerDetails {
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
    battlEye: s.ark?.battleye ?? false,
    perspective: null,
    gameTime: null,
    mods: [],
    modListIncomplete: false,
    pingMs: ping ?? 0,
    discord: s.discord,
    rust: s.rust,
    sevenDays: s.sevenDays,
    scum: s.scum,
    pz: s.pz,
    ark: s.ark,
    preview: true,
  };
}

export interface ServerBrowserOptions<K extends string> {
  game: Exclude<GameId, 'dayz'>;
  settings: Settings;
  onSettings: (s: Settings) => void;
  /** On screen (this game chosen, Browse open): only then does the page keep asking for pings and friends. */
  active: boolean;
  favorites: SavedServer[];
  recent: SavedServer[];
  /** The game's own filters; true keeps the server. Keep it stable (useCallback) so the list is not sorted again on every render. */
  matches: (s: BrowseServer) => boolean;
  /** What the player chose, when `matches` also changes for other reasons: only a new choice sends the list back to the top. */
  chosen?: unknown;
  /** Value of a game column for sorting; null sorts last. */
  sortValue: (s: BrowseServer, k: K) => SortValue;
  /** First direction when a column is picked. */
  defaultDir: Record<K, 1 | -1>;
  /**
   * No ping answer means offline: those rows go to the end and say so. Not for SCUM and ARK,
   * whose hosts often drop pings although the server runs.
   */
  silentIsOffline?: boolean;
  /** List values to carry into the open details after a row refresh (players are always carried). */
  mergeRefreshed?: (cur: ServerDetails, row: BrowseServer) => ServerDetails;
  /** The game can ask a server that is not in the list (A2S): offers the Direct connect tab. */
  directConnect?: boolean;
  /** More text the search looks in besides name and address (ARK: the map). */
  searchAlso?: (s: BrowseServer) => string;
}

export function useServerBrowser<K extends string>(o: ServerBrowserOptions<K>) {
  const { game, settings, onSettings, active, favorites, recent, matches, searchAlso, silentIsOffline = true, directConnect = false } = o;
  const [list, setList] = useState<BrowseList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [pings, setPings] = useState<Record<string, number | null>>({});
  const [pingRunning, setPingRunning] = useState(false);
  const pingVersion = useRef<number | undefined>(undefined);
  const [search, setSearch] = useState('');
  const [maxPing, setMaxPing] = useSavedFilter(game, 'maxPing', DEFAULT_MAX_PING);
  const [minPlayers, setMinPlayers] = useSavedFilter(game, 'minPlayers', 0);
  const [hideFull, setHideFull] = useSavedFilter(game, 'hideFull', false);
  const [savedNoPassword, setNoPassword] = useSavedFilter(game, 'noPassword', false);
  /** The list says which servers need a password. If it says so for none, "No password" would promise what nobody knows: not offered, not applied. */
  const passwordsKnown = useMemo(() => !list || list.servers.some((s) => s.passwordProtected != null), [list]);
  const noPassword = savedNoPassword && passwordsKnown;
  const [scope, setScope] = useState<Scope>('all');
  /** Steam friends playing this game (once turned on in Settings), refreshed every half minute while on screen. */
  const { friends, friendsOn } = useSteamFriends(game, settings.showFriends, active);
  const [listSort, setListSort] = useState<Sort<K>>({ key: 'players', dir: -1 });
  /** The Played tab keeps its own order: last played first. */
  const [playedSort, setPlayedSort] = useState<Sort<K>>({ key: 'played', dir: -1 });
  const [sort, setSort] = scope === 'played' ? [playedSort, setPlayedSort] : [listSort, setListSort];
  const [pinFilters, setPinFiltersState] = useState(getPinFilters);
  const commonActive = maxPing > 0 || minPlayers > 0 || hideFull || noPassword;
  const resetCommon = () => {
    setMaxPing(0);
    setMinPlayers(0);
    setHideFull(false);
    setNoPassword(false);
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
  /** Server the Direct connect tab found, while it is open in the details column. */
  const [directFound, setDirectFound] = useState<string | null>(null);
  const [directLoading, setDirectLoading] = useState(false);
  const [directError, setDirectError] = useState<string | null>(null);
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
    const [result] = await Promise.all([api.listServers(game), new Promise<void>((r) => setTimeout(r, 600))]);
    setLoading(false);
    if (!result.ok) return setError(result.error);
    setList(result.value);
    setLoadedAt(Date.now());
    await api.startPingSweep(game);
    await pullPings();
  }, [game, pullPings]);

  useEffect(() => {
    void load();
  }, [load]);

  // Pings are shared between the games: a sweep that runs for another game takes this list in and
  // measures it after, so the page keeps asking while servers still wait for their value. Only
  // while on screen: a hidden page catches up with the changes when it shows again.
  const waiting = useMemo(() => (list?.servers ?? []).some((s) => pings[s.address] === undefined), [list, pings]);
  useEffect(() => {
    if (!active || (!pingRunning && !waiting)) return;
    void pullPings();
    const timer = setInterval(() => void pullPings(), 1000);
    return () => clearInterval(timer);
  }, [active, pingRunning, waiting, pullPings]);

  const favoriteSet = useMemo(() => new Set(favorites.map(key)), [favorites]);
  const recentSet = useMemo(() => new Set(recent.map(key)), [recent]);
  /** When each played server was last joined (Unix ms). */
  const lastPlayed = useMemo(() => new Map(recent.map((s) => [key(s), s.lastJoined || null])), [recent]);
  const pingMatters = maxPing > 0 || sort.key === 'ping';
  const filterPings = pingMatters ? pings : null;

  /**
   * Servers that gave no answer to the ping sweep go to the end once the sweep is done (as in DayZ),
   * also when another game's sweep measured them before this list came.
   */
  const [silent, setSilent] = useState<Set<string>>(() => new Set());
  const listedAt = list?.generatedAt;
  useEffect(() => {
    if (pingRunning || !silentIsOffline) return;
    setSilent(new Set(Object.keys(pings).filter((a) => pings[a] === null)));
  }, [pingRunning, waiting, listedAt]); // eslint-disable-line react-hooks/exhaustive-deps -- only when a sweep ends or a list comes

  const { sortValue } = o;
  const sortRef = useRef(sortValue);
  sortRef.current = sortValue;

  /** Servers that pass search and filters, before the tab is applied. */
  const matching = useMemo(() => {
    const found = searchFor(search);
    const rows = (list?.servers ?? []).filter((s) => {
      if (found && !found({ name: s.name, address: s.address, also: searchAlso?.(s), roleplay: s.rust?.modes.includes('roleplay') })) return false;
      if (hideFull && s.players >= s.maxPlayers) return false;
      if (noPassword && s.passwordProtected) return false;
      if (minPlayers > 0 && s.players < minPlayers) return false;
      // Not measured (yet): stays in the list. Neither do saved servers and friends' servers go because of their ping.
      if (maxPing > 0 && (filterPings?.[s.address] ?? 0) > maxPing && !favoriteSet.has(s.address) && !recentSet.has(s.address) && !friendsOn.has(s.address)) return false;
      return matches(s);
    });
    const value = (s: BrowseServer): SortValue => {
      switch (sort.key) {
        case 'fav':
          return favoriteSet.has(s.address) ? 1 : 0;
        case 'name':
          return s.name.toLowerCase();
        case 'played':
          return lastPlayed.get(s.address) ?? null;
        case 'ping':
          return filterPings?.[s.address] ?? null;
        case 'players':
          return s.players;
        default:
          return sortRef.current(s, sort.key as K);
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
  }, [list, search, searchAlso, matches, hideFull, noPassword, minPlayers, maxPing, filterPings, sort, favoriteSet, recentSet, friendsOn, lastPlayed, silent]);

  const resetOn = [search, o.chosen ?? matches, hideFull, noPassword, minPlayers, maxPing, scope, sort];
  const { linked, link } = useLinkedServer(resetOn, list);
  const filtered = useMemo(
    () =>
      scope === 'all'
        ? linkedFirst(matching, list?.servers ?? [], linked)
        : scope === 'direct'
          ? []
          : scope === 'friends'
            ? matching.filter((s) => friendsOn.has(s.address))
            : matching.filter((s) => (scope === 'favorites' ? favoriteSet : recentSet).has(s.address)),
    [matching, list, linked, scope, favoriteSet, recentSet, friendsOn],
  );
  // Saved servers missing from the list (offline, wiping): greyed out at the end of their tab.
  const unlisted = useMemo(() => {
    if (!list) return { favorites: [], played: [] };
    const listed = new Set(list.servers.map((s) => s.address));
    const found = searchFor(search);
    const keep = (s: SavedServer) => !listed.has(key(s)) && (!found || found({ name: s.name ?? '', address: key(s) }));
    return { favorites: favorites.filter(keep), played: byLastPlayed(recent.filter(keep), playedSort.key === 'played' ? playedSort.dir : -1) };
  }, [list, search, favorites, recent, playedSort]);
  const unlistedHere = scope === 'favorites' ? unlisted.favorites : scope === 'played' ? unlisted.played : [];
  const scopeCounts = useMemo(
    () => ({
      favorites: matching.filter((s) => favoriteSet.has(s.address)).length + unlisted.favorites.length,
      played: matching.filter((s) => recentSet.has(s.address)).length + unlisted.played.length,
      friends: friends?.enabled ? friends.playing.length : undefined,
    }),
    [matching, favoriteSet, recentSet, unlisted, friends],
  );
  /** Friends in this game whose server is not in the list (main menu, private server, filtered out, or Steam does not say). */
  const friendsElsewhere = useMemo(() => {
    const listed = new Set(filtered.map((s) => s.address));
    return (friends?.playing ?? []).filter((f) => !f.server || !listed.has(f.server));
  }, [friends, filtered]);

  const { limit, showMore, scroller } = useRowLimit([...resetOn, linked]);

  // Visible rows are measured first (like the DayZ list).
  const visibleKey = filtered.slice(0, 60).map((s) => s.address).join(',');
  useEffect(() => {
    if (!active || !visibleKey || (!pingRunning && !waiting)) return;
    const timer = setTimeout(() => void api.prioritizePings(latestRows(filtered, limit).map((s) => s.address)), 200);
    return () => clearTimeout(timer);
  }, [active, visibleKey, limit, pingRunning, waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  // Opened or switched to (Olli 2026-12-18): the rows on screen are measured at once, not after
  // a sweep that runs for another game.
  const hasList = list !== null;
  useEffect(() => {
    if (!active || !hasList) return;
    const timer = setTimeout(() => {
      const addresses = filtered.slice(0, 40).map((s) => s.address);
      if (addresses.length) void api.pingVisible(game, addresses).then(() => pullPings());
    }, 150);
    return () => clearTimeout(timer);
  }, [active, hasList]); // eslint-disable-line react-hooks/exhaustive-deps

  function toggleSort(k: K | CommonSortKey) {
    const dirs: Record<CommonSortKey, 1 | -1> = { fav: -1, name: 1, played: -1, ping: 1, players: -1 };
    const first = (k in dirs ? dirs[k as CommonSortKey] : o.defaultDir[k as K]) ?? 1;
    setSort((prev) => (prev.key === k ? { key: k, dir: (prev.dir * -1) as 1 | -1 } : { key: k, dir: first }));
  }

  async function toggleFavorite(s: { host: string; port: number; queryPort?: number; name?: string | null }) {
    onSettings(await api.toggleFavorite({ host: s.host, port: s.port, queryPort: s.queryPort, name: s.name ?? undefined }, game));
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
    const result = await api.queryServer(address, queryPort, game);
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
    const result = await api.queryServer(address, saved.queryPort, game);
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

  /** Direct connect: asks a typed address and opens it in the details column. */
  async function openDirect(address: string, queryPort?: number) {
    setDirectLoading(true);
    setDirectError(null);
    setDirectFound(null);
    wanted.current = address;
    const result = await api.queryServer(address, queryPort, game);
    setDirectLoading(false);
    if (!result.ok) return setDirectError(result.error);
    const found = key(result.value);
    wanted.current = found;
    detailsCache.current.set(found, { details: result.value, at: Date.now() });
    setPings((prev) => ({ ...prev, [found]: result.value.pingMs }));
    setDirectFound(found);
    setEnterFrom(undefined);
    show(result.value);
  }

  async function refreshOne(s: BrowseServer, byClick = false) {
    setRefreshing((prev) => new Set(prev).add(s.address));
    const pingDone = api.pingServer(s.address, s.queryPort).then((ping) => {
      setPings((prev) => ({ ...prev, [s.address]: ping }));
      if (ping !== null) setSelected((cur) => (cur && key(cur) === s.address ? { ...cur, pingMs: ping } : cur));
    });
    const result = await api.refreshServer(s.address, s.queryPort, game);
    if (result.ok) {
      const server = result.value;
      setList((prev) => (prev ? { ...prev, servers: prev.servers.map((x) => (x.address === server.address ? server : x)) } : prev));
      setSelected((cur) => {
        if (!cur || key(cur) !== server.address) return cur;
        const next = { ...cur, players: server.players, maxPlayers: server.maxPlayers, queue: server.queue };
        return o.mergeRefreshed ? o.mergeRefreshed(next, server) : next;
      });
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
      slotWatchMenuItem(game, s),
      slotNoticeTestItem(game, s),
      'separator',
      { label: favorite ? t('Remove from favorites') : t('Add to favorites'), icon: favorite ? StarOff : Star, onSelect: () => void toggleFavorite(s) },
      { label: t('Copy address'), icon: Copy, onSelect: () => void navigator.clipboard.writeText(s.address) },
      { label: t('Copy name'), icon: Copy, onSelect: () => void navigator.clipboard.writeText(s.name) },
      !NEXUS_EDITION && { label: t('Copy share link'), icon: Share2, onSelect: () => void copyShareLink(s.address) },
    ]);
  }

  async function copyShareLink(address: string) {
    const link = await api.shareLink(address, game);
    if (link) await navigator.clipboard.writeText(link);
  }

  const shown = selected ? key(selected) : offline ? key(offline.server) : null;

  function refreshRow(s: BrowseServer) {
    if ((selected || offline) && shown !== s.address) void open(s.address, s.queryPort);
    void refreshOne(s, true);
  }

  // A shared link (gamehub://connect/<game>/<ip:port>) for this game opens the server, a clicked "slot is free" notice joins it.
  const openRef = useRef(open);
  openRef.current = open;
  // SCUM and ARK servers are known only from their list: a request made before it is loaded waits for it.
  const awaitsList = (game === 'scum' || game === 'asa') && !list && !error;
  useEffect(() => {
    if (awaitsList) return;
    const take = () => {
      const request = takePendingOpen(game);
      if (request) {
        setScope('all');
        if (request.link) link(request.address);
        void openRef.current(request.address, request.queryPort).then((ok) => ok && request.join && setAutoJoin(key(ok)));
      }
    };
    take();
    window.addEventListener(OPEN_SERVER_EVENT, take);
    return () => window.removeEventListener(OPEN_SERVER_EVENT, take);
  }, [game, link, awaitsList]);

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

  const totalPlayers = useMemo(() => (list?.servers ?? []).reduce((sum, s) => sum + s.players, 0), [list]);
  const listedRow = selected ? list?.servers.find((s) => s.address === key(selected)) : undefined;

  function closeDetails() {
    setEnterFrom(undefined);
    wanted.current = null;
    setSelected(null);
    setDirectFound(null);
  }

  return {
    game,
    settings,
    onSettings,
    directConnect,
    list,
    error,
    loading,
    loadedAt,
    load,
    pings,
    search,
    setSearch,
    maxPing,
    setMaxPing,
    minPlayers,
    setMinPlayers,
    hideFull,
    setHideFull,
    noPassword,
    passwordsKnown,
    setNoPassword,
    commonActive,
    resetCommon,
    scope,
    setScope,
    friends,
    friendsOn,
    friendsElsewhere,
    sort,
    toggleSort,
    limit,
    showMore,
    scroller,
    pinFilters,
    setPinFilters: (on: boolean) => {
      setPinFilters(on);
      setPinFiltersState(on);
    },
    favoriteSet,
    recentSet,
    lastPlayed,
    filtered,
    unlistedHere,
    scopeCounts,
    totalPlayers,
    selected,
    listedRow,
    offline,
    setOffline,
    shown,
    enterFrom,
    setEnterFrom,
    opening,
    openError,
    updating,
    refreshing,
    unreachable,
    flash,
    silentIsOffline,
    open,
    openSaved,
    openDirect,
    directFound,
    directLoading,
    directError,
    refreshOne,
    toggleFavorite,
    autoJoin,
    setAutoJoin,
    rowActions,
    copyShareLink,
    closeDetails,
  };
}

export type ServerBrowser<K extends string = string> = ReturnType<typeof useServerBrowser<K>>;

export interface RowActions {
  open: (s: BrowseServer) => void;
  menu: (e: ReactMouseEvent, s: BrowseServer) => void;
  favorite: (s: BrowseServer) => void;
  refresh: (s: BrowseServer) => void;
}
