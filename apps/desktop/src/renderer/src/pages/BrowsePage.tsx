import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react';
import { ArrowDownToLine, Clock, Copy, Eye, Gauge, Info, MapPin, Play, RotateCcw, SearchX, Share2, ShieldAlert, Star, StarOff, Trash2, Users, WifiOff } from 'lucide-react';
import { showContextMenu } from '../components/ContextMenu';
import { DiscordLogo, PuzzleUpright } from '../components/icons';
import type { BrowseList, BrowseServer, FriendsView, SavedServer, ServerDetails, ServerRegion, Settings } from '../../../shared/ipc';
import { locale, msg, t } from '../lib/i18n';
import { REGIONS, ipDataCredit, regionLabel } from '../lib/regions';
import { api, formatBytes } from '../lib/api';
import { modSize, rememberModSizes } from '../lib/mod-format';
import { linkedFirst, useLinkedServer } from '../lib/useLinkedServer';
import { OPEN_SERVER_EVENT, SHOW_BROWSE_EVENT, endServerDownload, takePendingOpen, getServerDownload, getServerDownloads, showServer, useServerDownloads } from '../lib/server-downloads';
import { endJoining, getLaunchState, postNotice, startLaunch } from '../lib/launch';
import { LONG_WAIT_SECONDS, downloadSeconds, formatWait, formatWaitShort } from '../lib/eta';
import { ServerPanel } from '../components/ServerPanel';
import { Badge, Button, Card, Chip, Notice, Spinner, StarIcon } from '../components/ui';
import { groupMaps, mapId, mapLabel } from '../lib/maps';
import { MapPicker } from '../components/GroupPicker';
import { Dropdown, type DropdownOption } from '../components/Dropdown';
import { ModPicker, normalizeModName, type ModChoice } from '../components/ModPicker';
import { SortArrows } from '../components/SortHeader';
import { isFreshWipe, parseWipe, wipeLabel, type WipeInfo } from '../lib/wipe';
import { isRoleplay } from '../lib/roleplay';
import { searchFor } from '../lib/search';
import { pvpMode, type PvpMode } from '../lib/pvp-mode';
import { PvpDropdown, pvpChoiceLabel } from '../components/PvpDropdown';
import { LockMark } from '../components/LockMark';
import { QueueMark } from '../components/QueueMark';
import { SlotWatchMark, slotNoticeTestItem, slotWatchMenuItem } from '../components/SlotAlerts';
import { getPinFilters, getShowSuspect, setPinFilters, setShowSuspect } from '../lib/prefs';
import { DEFAULT_MAX_PING, useSavedFilter } from '../lib/saved-filters';
import { SearchBar, type ActiveFilter } from '../components/SearchBar';
import { useHoverGlide } from '../components/HoverGlide';
import { DirectConnect } from '../components/DirectConnect';
import { FriendsMark, FriendsNote } from '../components/Friends';
import { FillBar, PingValue, opts } from '../components/GameBrowser';
import { OfflinePanel } from '../components/OfflinePanel';
import { NameHeader, ServerListBox } from '../components/NameColumn';
import { LastPlayedCell, LastPlayedLine, PLAYED_NARROW, PLAYED_WIDE } from '../components/LastPlayed';
import { NEXUS_EDITION } from '../lib/edition';
import { byLastPlayed } from '../lib/last-played';
import { PlayMark } from '../components/PlayMark';
import { useStreamerMode } from '../lib/streamer-mode';
import { ServerAddress, ServerName } from '../components/StreamerMode';
import { ListTabs, type ListTab } from '../components/ListTabs';
import { useSteamFriends } from '../lib/friends';
import { latestRows, useRowLimit } from '../lib/useRowLimit';
import { LoadMore } from '../components/LoadMore';
import { Turn } from '../components/Turn';

type Scope = 'all' | 'favorites' | 'played' | 'friends' | 'direct';
/** Window event that switches Browse to the Favorites tab, e.g. after the DZSA import. */
export const SHOW_FAVORITES_EVENT = 'gamehub:show-favorites';
export { OPEN_SERVER_EVENT };

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type ModFilter = 'all' | 'modded' | 'vanilla';
type Perspective = 'all' | '1PP' | '3PP';
type SortKey = 'fav' | 'name' | 'played' | 'map' | 'time' | 'ping' | 'mods' | 'players';
type Sort = { key: SortKey; dir: 1 | -1 };

/** Live details younger than this are shown again without asking the server. */
const DETAILS_FRESH_MS = 15_000;
/** Live details up to this age are shown at once on a click, while a fresh query runs behind them. */
const DETAILS_KEEP_MS = 5 * 60_000;
/** How long "did not answer" stays over the row that was clicked. */
const FLASH_MS = 5_000;
/** Row mark for a server that gave no answer to the ping (offline, restarting, or its query port is blocked). */
const NO_PING_ANSWER = msg('No answer to the ping. The server may be offline or restarting, or its query port is blocked.');
/**
 * Server list columns. The list sits in a size container: when the detail panel is open on a
 * small window, the Time and Mods columns are dropped and the others shrink, so the name keeps its room.
 */
const GRID =
  'server-columns grid grid-cols-[28px_minmax(0,1fr)_56px_64px_28px] items-center gap-2 @lg:grid-cols-[28px_minmax(0,1fr)_88px_56px_64px_28px] @3xl:grid-cols-[28px_minmax(0,4fr)_var(--played-col,)_minmax(140px,1fr)_72px_120px_96px_32px] @3xl:gap-3 @4xl:grid-cols-[28px_minmax(0,4fr)_var(--played-col,)_minmax(140px,1fr)_72px_72px_120px_96px_32px]';
/** The Map column needs a medium-wide list, the Mods column a wide one, the Time column a bit more (see GRID). */
const MEDIUM_UP = 'hidden @lg:block';
const WIDE_ONLY = 'hidden @3xl:block';
const TIME_ONLY = 'hidden @4xl:block';
/** Direction a column sorts in when it is first clicked. */
const DEFAULT_DIR: Record<SortKey, 1 | -1> = { fav: -1, name: 1, played: -1, map: 1, time: 1, ping: 1, mods: 1, players: -1 };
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
  ['10', msg('10+ players')],
  ['30', msg('30+ players')],
  ['60', msg('60+ players')],
];

const key = (s: { host: string; port: number }) => `${s.host}:${s.port}`;

/**
 * Details column on open, close and server change (Olli, 2026-12-03: slower and further): the old
 * server slides out, then the new one slides in from where it sits in the list (up or down), or
 * from the right when the column opens. `custom` is the direction of the new server.
 */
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

export function BrowsePage({ settings, onSettings, active = true }: { settings: Settings; onSettings: (s: Settings) => void; /** On screen (this game chosen, Browse open). */ active?: boolean }) {
  const [list, setList] = useState<BrowseList | null>(null);
  const [pings, setPings] = useState<Record<string, number | null>>({});
  const [pingRunning, setPingRunning] = useState(false);
  /** Version of the last ping values received; the next poll only asks for newer ones. */
  const pingVersion = useRef<number | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [steamRunning, setSteamRunning] = useState(true);
  /** Average mod download speed on this PC (bytes/s), null until a first download was measured. */
  const [speed, setSpeed] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [map, setMap] = useSavedFilter('dayz', 'map', 'all');
  const [perspective, setPerspective] = useSavedFilter<Perspective>('dayz', 'perspective', 'all');
  const [mods, setMods] = useSavedFilter<ModFilter>('dayz', 'mods', 'all');
  /** Only servers whose mods are all installed already: join without any download. */
  const [haveMods, setHaveMods] = useSavedFilter('dayz', 'haveMods', false);
  const [maxPing, setMaxPing] = useSavedFilter('dayz', 'maxPing', DEFAULT_MAX_PING);
  const [hideFull, setHideFull] = useSavedFilter('dayz', 'hideFull', false);
  const [hidePassword, setHidePassword] = useSavedFilter('dayz', 'hidePassword', false);
  const [minPlayers, setMinPlayers] = useSavedFilter('dayz', 'minPlayers', 0);
  /** Where the server stands (by its IP address, from the server list). */
  const [region, setRegion] = useSavedFilter<'all' | ServerRegion>('dayz', 'region', 'all');
  /** "Needs mod": Workshop ids or name fragments; a server must have every one of them. */
  const [requiredMods, setRequiredMods] = useSavedFilter<string[]>('dayz', 'requiredMods', []);
  /** Tabs above the list: every server, only favourites, only servers joined before, or join by address. Not a filter: "Clear all" keeps it. */
  const [scope, setScope] = useState<Scope>('all');
  /** Only servers whose name says they were wiped within the last week. */
  const [freshWipe, setFreshWipe] = useSavedFilter('dayz', 'freshWipe', false);
  /** Only roleplay servers, going by the name (RP, Roleplay, Semi-RP …). */
  const [roleplay, setRoleplay] = useSavedFilter('dayz', 'roleplay', false);
  /** PvP, PvE or both, going by the name (DayZ has no setting for it in the server list). */
  const [pvp, setPvp] = useSavedFilter<'any' | PvpMode>('dayz', 'pvp', 'any');
  /** Servers that look fake (bots, copied names, test servers) are hidden from "All servers" unless this is on. */
  const [showSuspect, setShowSuspectState] = useState(getShowSuspect);
  const changeShowSuspect = (on: boolean) => {
    setShowSuspect(on);
    setShowSuspectState(on);
  };
  // The search box is left alone: it is not one of the filters below it.
  const filtersActive =
    map !== 'all' || perspective !== 'all' || mods !== 'all' || haveMods || maxPing !== 0 || minPlayers !== 0 || region !== 'all' || requiredMods.length > 0 || hideFull || hidePassword || freshWipe || roleplay || pvp !== 'any' || showSuspect;
  const resetFilters = () => {
    setMap('all');
    setPerspective('all');
    setMods('all');
    setHaveMods(false);
    setMaxPing(0);
    setMinPlayers(0);
    setRegion('all');
    setRequiredMods([]);
    setHideFull(false);
    setHidePassword(false);
    setFreshWipe(false);
    setRoleplay(false);
    setPvp('any');
    changeShowSuspect(false);
  };
  const [listSort, setListSort] = useState<Sort>({ key: 'players', dir: -1 });
  /** The Played tab keeps its own order: last played first. */
  const [playedSort, setPlayedSort] = useState<Sort>({ key: 'played', dir: -1 });
  const [sort, setSort] = scope === 'played' ? [playedSort, setPlayedSort] : [listSort, setListSort];
  const rowGlide = useHoverGlide<HTMLDivElement>();
  const streamer = useStreamerMode();
  const reduceMotion = useReducedMotion();
  const [selected, setSelected] = useState<ServerDetails | null>(null);
  /** The server in the details column right now, also after an await. */
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  /** Last live answer per server address: a second click shows it at once. */
  const detailsCache = useRef(new Map<string, { details: ServerDetails; at: number }>());
  /** Address of the latest click: a slower answer for a server clicked before it does not replace it. */
  const wanted = useRef<string | null>(null);
  /** Server whose live details are still being fetched (the details column shows it as updating). */
  const [updating, setUpdating] = useState<string | null>(null);
  const [enterFrom, setEnterFrom] = useState<'above' | 'below' | undefined>(undefined);
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  /** Listed servers that did not answer when clicked (address → why), marked in their row until they answer again. */
  const [unreachable, setUnreachable] = useState<Record<string, string>>({});
  /** The row that just failed shows its message over itself for a few seconds, instead of a banner that moves the list. */
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);
  /** A server answered or did not: updates its mark in the list. */
  const markReachable = useCallback((address: string, error: string | null) => {
    setUnreachable((prev) => {
      if (error === null) {
        if (!(address in prev)) return prev;
        const { [address]: _gone, ...rest } = prev;
        return rest;
      }
      return { ...prev, [address]: error };
    });
  }, []);
  /** A saved server that is not in the list and did not answer when picked: shown greyed out in the details column. */
  const [offline, setOffline] = useState<{ server: SavedServer; error: string } | null>(null);
  const [refreshing, setRefreshing] = useState<Set<string>>(new Set());
  /** Filters always visible under the search (Settings → Always show filters) instead of in its panel. */
  const [pinFilters, setPinFiltersState] = useState(getPinFilters);
  /** Servers whose mods are downloading (started in the details column): shown with their progress at the top of the list. */
  const serverDownloads = useServerDownloads();
  const downloadingSet = useMemo(() => new Set(serverDownloads.map((d) => d.address)), [serverDownloads]);
  /** Overall progress per downloading server, in percent. */
  const [downloadShare, setDownloadShare] = useState<Record<string, number>>({});
  /** Steam friends playing DayZ (once turned on in Settings), refreshed every half minute. */
  const { friends, friendsOn } = useSteamFriends('dayz', settings.showFriends, active);

  /** Fetches the ping values that changed since the last call and merges them in. */
  const pullPings = useCallback(async () => {
    const snap = await api.getPings(pingVersion.current);
    pingVersion.current = snap.version;
    setPingRunning(snap.running);
    if (snap.full) setPings(snap.pings);
    else if (Object.keys(snap.pings).length > 0) setPings((prev) => ({ ...prev, ...snap.pings }));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    // The old message goes away while loading, and the spinner stays up for a moment,
    // so a quick answer (or a quick failure) still shows that the list was reloaded.
    setError(null);
    const [result, env, estimate] = await Promise.all([api.listServers(), api.getEnvironment().catch(() => null), api.getDownloadEstimate().catch(() => null), pause(600)]);
    setLoading(false);
    if (env) setSteamRunning(env.steamApiReady);
    if (estimate) setSpeed(estimate.averageBytesPerSecond);
    if (!result.ok) return setError(result.error);
    setList(result.value);
    rememberModSizes(Object.entries(result.value.modSizes ?? {}));
    setLoadedAt(Date.now());
    await api.startPingSweep();
    await pullPings();
  }, [pullPings]);

  useEffect(() => {
    void load();
  }, [load]);

  // "Show favorites" after the DZSA import lands here.
  useEffect(() => {
    const show = () => setScope('favorites');
    window.addEventListener(SHOW_FAVORITES_EVENT, show);
    return () => window.removeEventListener(SHOW_FAVORITES_EVENT, show);
  }, []);

  // The "Steam is not running" note goes away by itself once Steam has started.
  useEffect(() => {
    if (steamRunning) return;
    const timer = setInterval(async () => {
      const env = await api.getEnvironment().catch(() => null);
      if (env?.steamApiReady) setSteamRunning(true);
    }, 5_000);
    return () => clearInterval(timer);
  }, [steamRunning]);

  // Right after the first start the quick speed test is still running: pick up its result.
  useEffect(() => {
    if (speed !== null) return;
    let tries = 0;
    const timer = setInterval(async () => {
      const estimate = await api.getDownloadEstimate().catch(() => null);
      if (estimate?.averageBytesPerSecond || ++tries >= 12) {
        if (estimate?.averageBytesPerSecond) setSpeed(estimate.averageBytesPerSecond);
        clearInterval(timer);
      }
    }, 5_000);
    return () => clearInterval(timer);
  }, [speed]);

  // Pull ping results while the background sweep is running, and only while DayZ is on screen:
  // a hidden page catches up with the changes when it shows again.
  useEffect(() => {
    if (!pingRunning || !active) return;
    void pullPings();
    const timer = setInterval(() => void pullPings(), 1000);
    return () => clearInterval(timer);
  }, [pingRunning, active, pullPings]);

  // Mod lists this PC reads itself (opened details, background reads of servers the GameHub
  // service has no list for) reach the rows as they come in.
  const modListVersion = useRef(0);
  const hasList = list !== null;
  useEffect(() => {
    if (!hasList) return;
    let live = true;
    const pull = async () => {
      const update = await api.getModListUpdates(modListVersion.current).catch(() => null);
      if (!live || !update) return;
      modListVersion.current = update.version;
      if (update.servers.length === 0) return;
      const rows = new Map(update.servers.map((s) => [s.address, s]));
      setList((prev) => (prev ? { ...prev, modNames: { ...prev.modNames, ...update.modNames }, servers: prev.servers.map((x) => rows.get(x.address) ?? x) } : prev));
    };
    const timer = setInterval(() => void pull(), 4000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [hasList]);

  const mapGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of list?.servers ?? []) counts.set(mapId(s.map), (counts.get(mapId(s.map)) ?? 0) + 1);
    return groupMaps(counts);
  }, [list]);

  // Wipe hints from the server names ("WIPE 14.11", "FRESH WIPE"), read once per list.
  const wipes = useMemo(() => {
    const map = new Map<string, WipeInfo>();
    const now = Date.now();
    for (const s of list?.servers ?? []) {
      const w = parseWipe(s.name, now);
      if (w) map.set(s.address, w);
    }
    return map;
  }, [list]);

  const recentSet = useMemo(() => new Set(settings.recent.map(key)), [settings.recent]);
  /** When each played server was last joined (Unix ms). */
  const lastPlayed = useMemo(() => new Map(settings.recent.map((s) => [key(s), s.lastJoined || null])), [settings.recent]);
  const favoriteSet = useMemo(() => new Set(settings.favorites.map(key)), [settings.favorites]);
  const pingOf = useCallback((s: BrowseServer) => pings[s.address], [pings]);
  // Filtering and sorting only depend on ping when a ping filter or the ping column is used;
  // otherwise new ping values just update the visible rows instead of re-sorting the list.
  const pingMatters = maxPing > 0 || sort.key === 'ping';
  const filterPingOf = useMemo(() => (pingMatters ? pingOf : null), [pingMatters, pingOf]);
  /**
   * Servers that gave no answer to the ping sweep: sorted to the end of the list. Taken once the
   * sweep is done, not on every value, so rows do not jump while it runs or when one row is clicked.
   */
  const [silent, setSilent] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (pingRunning) return;
    setSilent(new Set(Object.keys(pings).filter((a) => pings[a] === null)));
  }, [pingRunning]); // eslint-disable-line react-hooks/exhaustive-deps -- only when a sweep ends

  // Every mod in the list with the number of servers using it, most used first.
  const modChoices = useMemo((): ModChoice[] => {
    const counts = new Map<string, number>();
    for (const s of list?.servers ?? []) for (const id of s.modIds ?? []) counts.set(id, (counts.get(id) ?? 0) + 1);
    const names = list?.modNames ?? {};
    return [...counts.entries()]
      .map(([id, servers]) => ({ id, name: names[id] ?? t('Mod {id}', { id }), servers }))
      .sort((a, b) => b.servers - a.servers || a.name.localeCompare(b.name));
  }, [list]);

  // One set per chosen entry, and a server needs a mod from each set. A Workshop id picks exactly
  // that mod; free text matches every mod whose name contains it.
  const requiredIdSets = useMemo(() => {
    const sets = requiredMods.map((entry) => {
      const q = entry.trim().toLowerCase();
      if (/^\d+$/.test(q)) return new Set([q]);
      const norm = normalizeModName(q);
      return new Set(modChoices.filter((m) => normalizeModName(m.name).includes(norm)).map((m) => m.id));
    });
    return sets.length > 0 ? sets : null;
  }, [requiredMods, modChoices]);

  /** Servers that pass the filters, before the All / Favourites / Played tab is applied. */
  const matching = useMemo(() => {
    const found = searchFor(search);
    const result = (list?.servers ?? []).filter((s) => {
      if (found && !found(s)) return false;
      if (map !== 'all' && mapId(s.map) !== map) return false;
      if (perspective !== 'all' && s.perspective !== perspective) return false;
      if (hideFull && s.players >= s.maxPlayers) return false;
      if (hidePassword && s.passwordProtected === true) return false;
      if (minPlayers > 0 && s.players < minPlayers) return false;
      if (region !== 'all' && s.region !== region) return false;
      if (requiredIdSets && !requiredIdSets.every((ids) => (s.modIds ?? []).some((id) => ids.has(id)))) return false;
      if (freshWipe && !isFreshWipe(wipes.get(s.address) ?? null)) return false;
      if (roleplay && !isRoleplay(s.name)) return false;
      if (pvp !== 'any' && pvpMode(s.name) !== pvp) return false;
      // Unknown mod lists count as "might need a download" and stay out.
      if (haveMods && s.missingMods !== 0) return false;
      // Not measured (yet): stays in the list. Neither do saved servers and friends' servers go because of their ping.
      if (maxPing > 0 && (filterPingOf?.(s) ?? 0) > maxPing && !favoriteSet.has(s.address) && !recentSet.has(s.address) && !friendsOn.has(s.address)) return false;
      if (mods === 'vanilla') return s.modCount === 0;
      if (mods === 'modded') return (s.modCount ?? (s.modded ? 1 : 0)) > 0;
      return true;
    });
    // Unknown values (no ping yet, mod list not crawled) always sort last.
    const value = (s: BrowseServer): number | string | null => {
      switch (sort.key) {
        case 'fav':
          return favoriteSet.has(s.address) ? 1 : 0;
        case 'name':
          return s.name.toLowerCase();
        case 'played':
          return lastPlayed.get(s.address) ?? null;
        case 'map':
          return mapLabel(mapId(s.map)).toLowerCase();
        case 'time':
          return s.gameTime?.padStart(5, '0') ?? null; // "9:05" sorts before "14:05"
        case 'ping':
          return filterPingOf?.(s) ?? null;
        case 'mods':
          return s.missingMods === null ? null : s.missingMods * 1000 + (s.modCount ?? 0);
        case 'players':
          return s.players;
      }
    };
    return result.sort((a, b) => {
      // Servers whose mods are downloading stay on top, whatever the sort, so they are easy to find again (Olli, 2026-12-16).
      const la = downloadingSet.has(a.address);
      const lb = downloadingSet.has(b.address);
      if (la !== lb) return la ? -1 : 1;
      // Servers that did not answer the ping sweep go to the end, whatever the sort.
      const da = silent.has(a.address);
      const db = silent.has(b.address);
      if (da !== db) return da ? 1 : -1;
      const va = value(a);
      const vb = value(b);
      if (va === null || vb === null) return va === vb ? 0 : va === null ? 1 : -1;
      return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
    });
  }, [list, search, map, perspective, mods, haveMods, maxPing, hideFull, hidePassword, minPlayers, region, requiredIdSets, freshWipe, roleplay, pvp, wipes, favoriteSet, recentSet, friendsOn, lastPlayed, filterPingOf, sort, silent, downloadingSet]);

  // Suspicious servers only leave "All servers": a favourite or a played server stays in its tab, with its badge.
  // The chosen mods, not `requiredIdSets`: those are made anew when mod lists come in, which must not send the user back to the top.
  const resetOn = [search, map, perspective, mods, haveMods, maxPing, hideFull, hidePassword, minPlayers, region, requiredMods, scope, freshWipe, roleplay, pvp, showSuspect, sort];
  const { linked, link } = useLinkedServer(resetOn, list);
  const passed = useMemo(() => (showSuspect ? matching : matching.filter((s) => !s.suspect?.length)), [matching, showSuspect]);
  const filtered = useMemo(
    () =>
      scope === 'all'
        ? linkedFirst(passed, list?.servers ?? [], linked)
        : scope === 'direct'
          ? []
          : scope === 'friends'
            ? matching.filter((s) => friendsOn.has(s.address))
            : matching.filter((s) => (scope === 'favorites' ? favoriteSet : recentSet).has(s.address)),
    [matching, passed, list, linked, scope, favoriteSet, recentSet, friendsOn],
  );
  const suspectHidden = scope === 'all' ? matching.length - passed.length : 0;
  // Saved servers missing from the server list (offline, or not listed by Steam right now): greyed out
  // at the end of the Favorites / Played tab. Only the search applies to them, the filters need list data.
  const unlisted = useMemo(() => {
    if (!list) return { favorites: [], played: [] };
    const listed = new Set(list.servers.map((s) => s.address));
    const found = searchFor(search);
    const keep = (s: SavedServer) => !listed.has(key(s)) && (!found || found({ name: s.name ?? '', address: key(s) }));
    return { favorites: settings.favorites.filter(keep), played: byLastPlayed(settings.recent.filter(keep), playedSort.key === 'played' ? playedSort.dir : -1) };
  }, [list, search, settings.favorites, settings.recent, playedSort]);
  const unlistedHere = scope === 'favorites' ? unlisted.favorites : scope === 'played' ? unlisted.played : [];
  // Saved servers that the search or filters hide: said under the Favorites / Played tab,
  // otherwise it looks as if they were gone.
  const hiddenSaved = useMemo(() => {
    if (!list || (scope !== 'favorites' && scope !== 'played')) return 0;
    const saved = scope === 'favorites' ? settings.favorites : settings.recent;
    return Math.max(0, new Set(saved.map(key)).size - filtered.length - unlistedHere.length);
  }, [list, scope, settings.favorites, settings.recent, filtered, unlistedHere]);
  // Tab counts follow the filters, so a tab shows exactly as many servers as its number says.
  const scopeCounts = useMemo(
    () => ({
      favorites: matching.filter((s) => favoriteSet.has(s.address)).length + unlisted.favorites.length,
      played: matching.filter((s) => recentSet.has(s.address)).length + unlisted.played.length,
      friends: friends?.enabled ? friends.playing.length : undefined,
    }),
    [matching, favoriteSet, recentSet, unlisted, friends],
  );

  const { limit, showMore, scroller } = useRowLimit([...resetOn, linked]);

  // Tell the background sweep which servers are on screen so they get measured first.
  const visibleKey = filtered.slice(0, 60).map((s) => s.address).join(',');
  useEffect(() => {
    if (!active || !visibleKey || !pingRunning) return;
    const timer = setTimeout(() => void api.prioritizePings(latestRows(filtered, limit).map((s) => s.address)), 200);
    return () => clearTimeout(timer);
  }, [active, visibleKey, limit, pingRunning]); // eslint-disable-line react-hooks/exhaustive-deps

  // Opened or switched to (Olli 2026-12-18): the rows on screen are measured at once, not after
  // a sweep that runs for another game.
  useEffect(() => {
    if (!active || !hasList) return;
    const timer = setTimeout(() => {
      const addresses = filtered.slice(0, 40).map((s) => s.address);
      if (addresses.length) void api.pingVisible('dayz', addresses).then(() => pullPings());
    }, 150);
    return () => clearTimeout(timer);
  }, [active, hasList]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow those downloads in the queue. Once nothing of one is left, its row gets fresh mod info, and a
  // join that waited for it starts: in the details column if it shows that server (it joins by itself),
  // else GameHub opens the server and joins.
  const followDownloads = useRef<() => Promise<void>>(async () => undefined);
  followDownloads.current = async () => {
    const running = getServerDownloads();
    if (running.length === 0) return;
    const view = await api.getDownloadQueue().catch(() => null);
    if (!view) return;
    const byId = new Map(view.items.map((i) => [i.workshopId, i]));
    const shares: Record<string, number> = {};
    for (const d of running) {
      const items = d.ids.flatMap((id) => byId.get(id) ?? []).filter((i) => i.state !== 'skipped');
      const pending = items.filter((i) => i.state === 'queued' || i.state === 'downloading');
      const total = items.reduce((sum, i) => sum + modSize(i.workshopId, i.bytesTotal), 0);
      const done = items.reduce((sum, i) => sum + (i.state === 'done' ? modSize(i.workshopId, i.bytesTotal) : i.bytesDone), 0);
      shares[d.address] = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
      if (pending.length > 0) continue;
      // Read again: cancelled, or already joining, while the queue was asked.
      const join = getServerDownload(d.address)?.join ?? false;
      // The launch screen goes straight from the downloads to the start.
      if (join && d.ids.every((id) => byId.get(id)?.state === 'done')) startLaunch({ game: 'dayz', address: d.address, name: d.name, phase: 'joining' });
      endServerDownload(d.address);
      delete shares[d.address];
      // Mods GameHub subscribed for it are remembered: "Remove this server's mods" can take them away later.
      void api.rememberServerDownloads(d.address, d.ids).then(refreshOwnMods, () => undefined);
      detailsCache.current.delete(d.address); // its mods are installed now
      const server = list?.servers.find((x) => x.address === d.address);
      if (server) void refreshOne(server);
      const allDone = d.ids.every((id) => byId.get(id)?.state === 'done');
      const current = selectedRef.current;
      if (join && allDone && (!current || key(current) !== d.address)) {
        window.dispatchEvent(new Event(SHOW_BROWSE_EVENT));
        // Cancelled on the launch screen while the details open: no join.
        void open(d.address, server?.queryPort).then((ok) => (ok && getLaunchState().launch?.phase === 'joining' ? setAutoJoin(d.address) : endJoining()));
      } else if (join && d.ids.some((id) => ['failed', 'skipped'].includes(byId.get(id)?.state ?? ''))) {
        // The launch screen goes away without a start: the details say why.
        postNotice(d.address, { kind: 'failed', ids: d.ids });
        showServer(d.address);
      }
    }
    setDownloadShare(shares);
  };
  const followingDownloads = serverDownloads.length > 0;
  useEffect(() => {
    if (!followingDownloads) return;
    void followDownloads.current();
    const timer = setInterval(() => void followDownloads.current(), 1000);
    return () => clearInterval(timer);
  }, [followingDownloads]);

  function toggleSort(k: SortKey) {
    setSort((prev) => (prev.key === k ? { key: k, dir: (prev.dir * -1) as 1 | -1 } : { key: k, dir: DEFAULT_DIR[k] }));
  }

  /** `byClick`: the player pressed the row's refresh button, so a failure shows over the row too. */
  async function refreshOne(s: BrowseServer, byClick = false) {
    setRefreshing((prev) => new Set(prev).add(s.address));
    // Ping first – it is back after one round trip; players and mods follow.
    // An open details column for this server takes the new values too, so both show the same.
    const pingDone = api.pingServer(s.address, s.queryPort).then((ping) => {
      setPings((prev) => ({ ...prev, [s.address]: ping }));
      if (ping !== null) setSelected((cur) => (cur && key(cur) === s.address ? { ...cur, pingMs: ping } : cur));
    });
    const result = await api.refreshServer(s.address, s.queryPort);
    if (result.ok) {
      const server = result.value;
      setList((prev) => (prev ? { ...prev, servers: prev.servers.map((x) => (x.address === server.address ? server : x)) } : prev));
      setSelected((cur) =>
        cur && key(cur) === server.address ? { ...cur, players: server.players, maxPlayers: server.maxPlayers, queue: server.queue } : cur,
      );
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

  async function toggleFavorite(s: BrowseServer) {
    onSettings(await api.toggleFavorite({ host: s.host, port: s.port, queryPort: s.queryPort, name: s.name }));
  }

  /** Puts a server in the details column; the slide direction follows its place in the list. */
  function show(details: ServerDetails) {
    setOffline(null);
    const found = key(details);
    const cur = selectedRef.current;
    if (!cur || key(cur) !== found) {
      // Slide direction: the new server is further down or further up the list than the open one.
      const before = cur ? filtered.findIndex((s) => s.address === key(cur)) : -1;
      const after = filtered.findIndex((s) => s.address === found);
      setEnterFrom(before < 0 || after < 0 || before === after ? undefined : after > before ? 'below' : 'above');
    }
    selectedRef.current = details;
    setSelected(details);
  }

  /**
   * Opens a server in the details column; the server, or null when it did not answer.
   *
   * The column shows at once: from the last live answer for this server (kept a few minutes), else
   * from the server list and what GameHub knows locally. The live query (players, mod list, bot check,
   * DLCs, ping) then runs in the background and replaces it. `force` always asks the server again.
   */
  async function open(address: string, queryPort?: number, force = false): Promise<ServerDetails | null> {
    wanted.current = address;
    setOpenError(null);
    const cached = detailsCache.current.get(address);
    const age = cached ? Date.now() - cached.at : Infinity;
    let early = false;
    if (!force && cached && age < DETAILS_KEEP_MS) {
      show(cached.details);
      early = true;
      if (age < DETAILS_FRESH_MS) return cached.details;
    } else if (!force) {
      const preview = await api.previewServer(address).catch(() => null);
      if (wanted.current !== address) return null;
      if (preview) {
        show({ ...preview, pingMs: pings[address] ?? preview.pingMs });
        early = true;
      }
    }
    const current = selectedRef.current;
    const inColumn = early || (current !== null && key(current) === address);
    if (!inColumn) setOpening(address);
    setUpdating(address);
    const result = await api.queryServer(address, queryPort);
    setUpdating((cur) => (cur === address ? null : cur));
    setOpening((cur) => (cur === address ? null : cur));
    if (result.ok) {
      // The server's own address: a typed one may lack the port, or name the query port instead.
      const found = key(result.value);
      const entry = { details: result.value, at: Date.now() };
      detailsCache.current.set(found, entry);
      if (found !== address) detailsCache.current.set(address, entry);
      // Same ping in the row as in the details column (the backend measured it the list's way).
      setPings((prev) => ({ ...prev, [found]: result.value.pingMs }));
      markReachable(found, null);
    }
    // A listed server that did not answer gets its mark in the row, also when another one was clicked since.
    const listed = !result.ok && (list?.servers ?? []).some((s) => s.address === address);
    if (!result.ok && listed) markReachable(address, result.error);
    // Another server was clicked meanwhile: this answer only goes into the cache.
    if (wanted.current !== address) return result.ok ? result.value : null;
    if (!result.ok) {
      if (inColumn) {
        // Keep what is shown, but stop waiting for the live answer (a join then uses the list's data).
        setSelected((cur) => (cur && key(cur) === address ? { ...cur, preview: false } : cur));
      }
      // In the list: the message shows over that row. Typed or shared addresses keep the note above the list.
      if (listed) setFlash(address);
      else setOpenError(result.error);
      return null;
    }
    show(result.value);
    return result.value;
  }

  /** Server found through Direct connect: it gets a Join button right under the address field. */
  const [directFound, setDirectFound] = useState<string | null>(null);
  const directServer = selected && directFound === key(selected) ? selected : null;

  /** Server to join as soon as its details are open (right-click "Join server"). */
  const [autoJoin, setAutoJoin] = useState<string | null>(null);
  /** Server whose "Remove this server's mods" dialog opens once its details are shown (right-click). */
  const [removeRequest, setRemoveRequest] = useState<string | null>(null);
  /** Servers with mods GameHub downloaded only for them: their right-click menu offers to remove them. */
  const [ownMods, setOwnMods] = useState<Set<string>>(() => new Set());
  /** Mods of favourite and played servers from the server list: never offered by another server's "Remove this server's mods". */
  const savedServerMods = useMemo(() => {
    const saved = new Set([...favoriteSet, ...recentSet]);
    return (list?.servers ?? []).filter((s) => saved.has(s.address)).map((s) => [s.address, s.modIds ?? []] as const);
  }, [list, favoriteSet, recentSet]);
  const keepModsFor = useCallback((address: string) => new Set(savedServerMods.flatMap(([a, ids]) => (a === address ? [] : ids))), [savedServerMods]);
  const refreshOwnMods = useCallback(() => void api.getServersWithOnlyMods().then((list) => setOwnMods(new Set(list)), () => undefined), []);
  useEffect(refreshOwnMods, [refreshOwnMods, settings.favorites, settings.recent]);

  /** Right-click menu of a server row. */
  function serverMenu(e: ReactMouseEvent, s: BrowseServer) {
    const favorite = favoriteSet.has(s.address);
    showContextMenu(e, [
      { label: t('Join server'), icon: Play, onSelect: () => void open(s.address, s.queryPort).then((ok) => ok && setAutoJoin(s.address)) },
      { label: t('Show details'), icon: Info, onSelect: () => void open(s.address, s.queryPort) },
      slotWatchMenuItem('dayz', s),
      slotNoticeTestItem('dayz', s),
      'separator',
      { label: favorite ? t('Remove from favorites') : t('Add to favorites'), icon: favorite ? StarOff : Star, onSelect: () => void toggleFavorite(s) },
      { label: t('Copy address'), icon: Copy, onSelect: () => void navigator.clipboard.writeText(s.address) },
      !NEXUS_EDITION && { label: t('Copy share link'), icon: Share2, onSelect: () => void api.shareLink(s.address).then((link) => { if (link) void navigator.clipboard.writeText(link); }) },
      s.discord && { label: t('Open Discord'), icon: DiscordLogo, onSelect: () => void api.openDiscordInvite(s.discord!.code) },
      ownMods.has(s.address) && 'separator',
      ownMods.has(s.address) && { label: t("Remove this server's mods…"), icon: Trash2, danger: true, onSelect: () => void open(s.address, s.queryPort).then((ok) => ok && setRemoveRequest(s.address)) },
    ]);
  }

  /** Row callbacks that never change identity (so memoised rows don't re-render), calling the latest handlers. */
  const latest = useRef({ open, serverMenu, toggleFavorite, refreshRow });
  latest.current = { open, serverMenu, toggleFavorite, refreshRow };

  useEffect(() => {
    const openShared = () => {
      const request = takePendingOpen();
      if (!request) return;
      if (request.link) {
        setScope('all');
        link(request.address);
      }
      // From the "slot is free" notice: joins as soon as the details are open.
      void latest.current.open(request.address, request.queryPort).then((ok) => ok && request.join && setAutoJoin(key(ok)));
    };
    // A request made before this page mounted (DayZ was not picked yet) is waiting.
    openShared();
    window.addEventListener(OPEN_SERVER_EVENT, openShared);
    return () => window.removeEventListener(OPEN_SERVER_EVENT, openShared);
  }, [link]);
  const rowActions = useMemo<RowActions>(
    () => ({
      open: (s) => void latest.current.open(s.address, s.queryPort),
      menu: (e, s) => latest.current.serverMenu(e, s),
      favorite: (s) => void latest.current.toggleFavorite(s),
      refresh: (s) => latest.current.refreshRow(s),
    }),
    [],
  );

  function refreshRow(s: BrowseServer) {
    // With the details column open, refreshing another row shows that server there.
    if ((selected || offline) && shown !== s.address) void open(s.address, s.queryPort);
    void refreshOne(s, true);
  }

  /** Opens a saved server that is not in the list: the full details if it answers, else the offline view. */
  async function openSaved(saved: SavedServer) {
    const address = key(saved);
    wanted.current = address;
    setOpening(address);
    setOpenError(null);
    const result = await api.queryServer(address, saved.queryPort);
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

  /** Friends in DayZ whose server is not in the list (main menu, private server, or Steam does not say). */
  const friendsElsewhere = useMemo(() => {
    const listed = new Set(filtered.map((s) => s.address));
    return (friends?.playing ?? []).filter((f) => !f.server || !listed.has(f.server));
  }, [friends, filtered]);

  const isFavorite = selected ? favoriteSet.has(key(selected)) : false;
  /** Server shown in the details column, marked in the list. */
  const shown = selected ? key(selected) : offline ? key(offline.server) : null;

  const label = (pairs: Array<[string, string]>, v: string) => t(pairs.find(([k]) => k === v)?.[1] ?? v);
  // Servers per region, for the region filter's menu.
  const regionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of list?.servers ?? []) if (s.region) counts.set(s.region, (counts.get(s.region) ?? 0) + 1);
    return counts;
  }, [list]);
  // Servers per PvE / PvP / PvPvE, for that filter's menu.
  const pvpCounts = useMemo(() => {
    const counts: Record<PvpMode, number> = { pvp: 0, pve: 0, pvpve: 0 };
    for (const s of list?.servers ?? []) counts[pvpMode(s.name)] += 1;
    return counts;
  }, [list]);
  /** Filters that are on, as removable chips for the search bar. */
  const activeFilters: ActiveFilter[] = [
    map !== 'all' && { key: 'map', label: mapLabel(map), clear: () => setMap('all') },
    perspective !== 'all' && { key: 'perspective', label: perspective === '1PP' ? t('1PP only') : t('3PP only'), clear: () => setPerspective('all') },
    pvp !== 'any' && { key: 'pvp', label: pvpChoiceLabel(pvp), clear: () => setPvp('any') },
    mods !== 'all' && { key: 'mods', label: mods === 'modded' ? t('Modded') : t('Vanilla'), clear: () => setMods('all') },
    maxPing !== 0 && { key: 'ping', label: label(PING_LIMITS, String(maxPing)), clear: () => setMaxPing(0) },
    minPlayers !== 0 && { key: 'players', label: label(MIN_PLAYERS, String(minPlayers)), clear: () => setMinPlayers(0) },
    region !== 'all' && { key: 'region', label: regionLabel(region), clear: () => setRegion('all') },
    ...requiredMods.map((entry) => ({
      key: `mod:${entry}`,
      label: t('Needs {mod}', { mod: list?.modNames[entry] ?? entry }),
      clear: () => setRequiredMods((all) => all.filter((e) => e !== entry)),
    })),
    haveMods && { key: 'have', label: t('Ready to play'), clear: () => setHaveMods(false) },
    hideFull && { key: 'full', label: t('Not full'), clear: () => setHideFull(false) },
    hidePassword && { key: 'password', label: t('No password'), clear: () => setHidePassword(false) },
    freshWipe && { key: 'wipe', label: t('Fresh wipe'), clear: () => setFreshWipe(false) },
    roleplay && { key: 'rp', label: t('Roleplay'), clear: () => setRoleplay(false) },
    showSuspect && { key: 'suspect', label: t('Suspicious shown'), clear: () => changeShowSuspect(false) },
  ].filter((f): f is ActiveFilter => !!f);

  const filterControls = (
    <div className="flex flex-col gap-filter-gap">
      {/* In the search panel the close button sits top right: keep the dropdowns clear of it. */}
      <div className={`flex flex-wrap items-center gap-2 ${pinFilters ? '' : 'pr-9'}`}>
        <MapPicker value={map} onChange={setMap} groups={mapGroups} />
        <PvpDropdown
          value={pvp}
          onChange={setPvp}
          withPvpve
          counts={pvpCounts}
          footer={t('Going by the server name. DayZ is PvP unless the name says PvE.')}
        />
        <Dropdown label={t('Perspective')} className="min-w-36 max-w-72" icon={Eye} value={perspective} onChange={setPerspective} options={opts<Perspective>([['all', msg('1PP + 3PP')], ['1PP', msg('1PP only')], ['3PP', msg('3PP only')]])} />
        <Dropdown
          label={t('Mods')}
          icon={PuzzleUpright}
          value={mods}
          onChange={setMods}
          className="min-w-48 max-w-72"
          options={opts<ModFilter>([
            ['all', msg('Modded + vanilla')],
            ['modded', msg('Modded')],
            ['vanilla', msg('Vanilla')],
          ])}
        />
        <ModPicker value={requiredMods} onChange={setRequiredMods} mods={modChoices} />
        <Dropdown
          label={t('Region')}
          className="min-w-40 max-w-72"
          icon={MapPin}
          value={region}
          onChange={setRegion}
          options={[
            { value: 'all' as const, label: t('Any region') },
            ...REGIONS.map((r) => ({ value: r.id, label: t(r.label), meta: (regionCounts.get(r.id) ?? 0).toLocaleString(locale()) })),
          ]}
          footer={
            <button type="button" className="hover:text-accent" onClick={() => void api.openIpDataCredit(list?.source ?? 'gamehub')}>
              {ipDataCredit(list?.source)}
            </button>
          }
        />
        <Dropdown label={t('Ping')} className="min-w-40 max-w-72" icon={Gauge} value={String(maxPing)} onChange={(v) => setMaxPing(Number(v))} options={opts(PING_LIMITS)} footer={t('Favorites, played servers and servers without a ping always stay in the list.')} />
        <Dropdown label={t('Players')} className="min-w-40 max-w-72" icon={Users} value={String(minPlayers)} onChange={(v) => setMinPlayers(Number(v))} options={opts(MIN_PLAYERS)} />
      </div>
      {/* Quick filters: one click each. Favourites / played are the tabs above the list, 1PP is in the Perspective dropdown. */}
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        <Chip label={t('Ready to play')} title={t('All required mods installed: join without downloading anything')} checked={haveMods} onChange={setHaveMods} />
        <Chip label={t('Roleplay')} title={t('Roleplay servers, going by the server name (RP, Roleplay, Semi-RP …)')} checked={roleplay} onChange={setRoleplay} />
        <Chip label={t('Fresh wipe')} title={t('Wiped within the last 7 days, going by the server name')} checked={freshWipe} onChange={setFreshWipe} />
        <Chip label={t('Not full')} title={t('Hide servers with no free slot')} checked={hideFull} onChange={setHideFull} />
        <Chip label={t('No password')} title={t('Hide servers that need a password')} checked={hidePassword} onChange={setHidePassword} />
        <Chip
          label={t('Show suspicious')}
          title={t('Also list servers that look fake: bots instead of players, copied names, test servers. Hover their warning sign to see why.')}
          checked={showSuspect}
          onChange={changeShowSuspect}
        />
        {filtersActive && (
          <Button variant="secondary" className="ml-auto" onClick={resetFilters} title={t('Turn all filters off')}>
            <Trash2 className="size-4" aria-hidden />
            {t('Clear all')}
          </Button>
        )}
      </div>
    </div>
  );
  const totalPlayers = useMemo(() => (list?.servers ?? []).reduce((sum, s) => sum + s.players, 0), [list]);

  return (
    <div className="flex h-full flex-col gap-4 p-5">
      {/* Search spans the full width; the filters open in its panel (or sit under it when pinned). */}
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
            className="flex w-14 shrink-0 items-center justify-center cut-box bg-panel text-muted transition-colors hover:bg-chip-on hover:text-chip-text-on disabled:opacity-50"
          >
            {loading ? <Spinner /> : <RefreshIcon />}
          </button>
        }
      />
      {error && <Notice tone="bad">{t(error)}</Notice>}
      {!steamRunning && (
        <Notice tone="warn">{t('Steam is not running. The server list works without it, but you need Steam to download mods and join a server. Start Steam; this note goes away by itself.')}</Notice>
      )}
      {openError && scope !== 'direct' && <Notice tone="bad">{streamer.error(openError)}</Notice>}

      {/* Tabs sit right on top of the list box, the active one merges into it. A bit more room above them. */}
      <div className="mt-3 flex min-h-0 flex-1 flex-col">
        <div className="flex items-end gap-4 font-ui text-[11px] uppercase tracking-wide text-muted">
          <ScopeTabs
            value={scope}
            onChange={setScope}
            counts={scopeCounts}
          />
          {list && scope !== 'direct' && (
            // Narrow window: only the server count (and the suspicious link) stays, so the tabs keep their room.
            <span className="ml-auto shrink-[100] pb-2 text-right">
              {t('{n} servers', { n: filtered.length })}
              <span className="max-2xl:hidden"> · {t('{n} players online', { n: totalPlayers })}</span>
              {suspectHidden > 0 && (
                <>
                  {' · '}
                  <button
                    type="button"
                    onClick={() => changeShowSuspect(true)}
                    title={t('Servers that look fake: bots instead of players, copied names, test servers. Click to list them, with the reason.')}
                    className="uppercase underline-offset-2 hover:text-ink hover:underline"
                  >
                    {t('{n} suspicious hidden', { n: suspectHidden })}
                  </button>
                </>
              )}
              {loadedAt && (
                <span className="max-2xl:hidden">{` · ${t('updated {time}', { time: new Date(loadedAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })}`}</span>
              )}
            </span>
          )}
        </div>
        {/* The list box and the detail box start at the same height: column titles live inside the list box. */}
        {/* Wide enough: list and details side by side. Narrow: the details lie over the list as a panel, so the list keeps its width. */}
        <div className="@container/cols relative flex min-h-0 flex-1 gap-5">
          <ServerListBox grid={GRID} played={scope === 'played'}>
              {scope === 'direct' ? (
                <DirectConnect
                  loading={opening !== null}
                  error={openError}
                  onQuery={(address, queryPort) => {
                    setDirectFound(null);
                    void open(address, queryPort).then((s) => s && setDirectFound(key(s)));
                  }}
                  found={directServer}
                  onJoin={() => directServer && setAutoJoin(key(directServer))}
                />
              ) : (
              <>
              {/* Both reserve the scrollbar's room, so the titles line up with the rows. */}
              <div className={`${GRID} h-list-head shrink-0 overflow-hidden border-b border-line px-4 font-ui text-[13px] text-muted [scrollbar-gutter:stable]`}>
                <SortHeader label={<StarIcon />} title={t('Favorites first')} k="fav" sort={sort} onSort={toggleSort} hideArrows />
                <NameHeader>
                  <SortHeader label={t('Name')} k="name" sort={sort} onSort={toggleSort} />
                  {scope === 'played' && (
                    <span className={PLAYED_NARROW}>
                      <SortHeader label={t('Last played')} title={t('When you last joined the server')} k="played" sort={sort} onSort={toggleSort} />
                    </span>
                  )}
                </NameHeader>
                {scope === 'played' && (
                  <span className={PLAYED_WIDE}>
                    <SortHeader label={t('Last played')} title={t('When you last joined the server')} k="played" sort={sort} onSort={toggleSort} />
                  </span>
                )}
                <span className={MEDIUM_UP}>
                  <SortHeader label={t('Map')} k="map" sort={sort} onSort={toggleSort} />
                </span>
                <span className="hidden justify-end @4xl:flex">
                  <SortHeader label={t('Time')} title={t('Time of day in the game world')} k="time" sort={sort} onSort={toggleSort} align="right" />
                </span>
                <SortHeader label={t('Ping')} k="ping" sort={sort} onSort={toggleSort} align="right" />
                <span className="hidden justify-end @3xl:flex">
                  <SortHeader label={t('Mods')} k="mods" sort={sort} onSort={toggleSort} align="right" />
                </span>
                <SortHeader label={t('Players')} k="players" sort={sort} onSort={toggleSort} align="right" />
                <span />
              </div>
              <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
              {scope === 'friends' && <FriendsNote game="DayZ" view={friends} elsewhere={friendsElsewhere} onEnable={async () => onSettings(await api.updateSettings({ showFriends: true }))} />}
              {!list ? (
                <div className="flex items-center gap-2 p-5 text-muted">{loading ? <><Spinner /> {t('Loading servers…')}</> : t('No server list.')}</div>
              ) : scope === 'friends' && filtered.length === 0 ? null : filtered.length === 0 && unlistedHere.length === 0 && hiddenSaved === 0 ? (
                <div className="flex flex-col items-center gap-3 px-5 py-16 text-center">
                  <SearchX className="size-8 text-muted/60" aria-hidden />
                  <div className="text-ink">{search.trim() || filtersActive ? t('No servers match your filters.') : t('The server list is empty.')}</div>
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
                    <ServerRow
                      key={s.address}
                      server={s}
                      ping={pings[s.address]}
                      favorite={favoriteSet.has(s.address)}
                      active={shown === s.address}
                      opening={opening === s.address}
                      refreshing={refreshing.has(s.address)}
                      download={downloadingSet.has(s.address) ? (downloadShare[s.address] ?? 0) : null}
                      note={settings.notes[s.address]}
                      wipe={wipes.get(s.address)}
                      speed={speed}
                      friends={friendsOn.get(s.address)}
                      unreachable={unreachable[s.address] ?? (pings[s.address] === null ? NO_PING_ANSWER : undefined)}
                      flash={flash === s.address}
                      lastPlayed={scope === 'played' ? (lastPlayed.get(s.address) ?? null) : undefined}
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
                      onToggleFavorite={async () => onSettings(await api.toggleFavorite(s))}
                      onOpen={() => void openSaved(s)}
                      lastPlayed={scope === 'played' ? s.lastJoined || null : undefined}
                    />
                  ))}
                </ul>
                {hiddenSaved > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-3 border-t border-line/60 px-5 py-4 text-sm text-muted">
                    {t(
                      scope === 'favorites'
                        ? search.trim() && filtersActive
                          ? msg('{n} more favorite servers are hidden by your search and filters.')
                          : search.trim()
                            ? msg('{n} more favorite servers are hidden by your search.')
                            : msg('{n} more favorite servers are hidden by your filters.')
                        : search.trim() && filtersActive
                          ? msg('{n} more played servers are hidden by your search and filters.')
                          : search.trim()
                            ? msg('{n} more played servers are hidden by your search.')
                            : msg('{n} more played servers are hidden by your filters.'),
                      { n: hiddenSaved },
                    )}
                    {filtersActive && (
                      <Button variant="secondary" onClick={resetFilters}>
                        <RotateCcw className="size-4" aria-hidden />
                        {t('Reset filter')}
                      </Button>
                    )}
                    {search.trim() && <Button variant="secondary" onClick={() => setSearch('')}>{t('Clear search')}</Button>}
                  </div>
                )}
                </div>
              )}
              {filtered.length > limit && <LoadMore limit={limit} onMore={showMore} />}
              </div>
              </>
              )}
          </ServerListBox>
          <AnimatePresence mode="wait" initial={false} custom={enterFrom}>
          {(selected || offline) && (
            <motion.div
              key={shown}
              custom={enterFrom}
              variants={reduceMotion ? undefined : PANEL_SLIDE}
              initial="enter"
              animate="center"
              exit="exit"
              className="absolute inset-y-0 right-0 z-20 flex w-[min(26rem,92%)] flex-col cut-box shadow-(--shadow-overlay) @5xl/cols:static @5xl/cols:w-[clamp(360px,45%,480px)] @5xl/cols:shrink-0 @5xl/cols:shadow-none"
            >
              {selected ? (
              <ServerPanel
                server={selected}
                isFavorite={isFavorite}
                onToggleFavorite={async () =>
                  onSettings(await api.toggleFavorite({ host: selected.host, port: selected.port, queryPort: selected.queryPort, name: selected.name }))
                }
                onRefresh={() => open(key(selected), selected.queryPort, true)}
                updating={updating === key(selected)}
                unreachable={unreachable[key(selected)]}
                region={list?.servers.find((s) => s.address === key(selected))?.region}
                listId={list?.servers.find((s) => s.address === key(selected))?.listId}
                restart={list?.servers.find((s) => s.address === key(selected))}
                listSource={list?.source}
                autoJoin={autoJoin === key(selected)}
                onAutoJoin={() => setAutoJoin(null)}
                keepMods={keepModsFor(key(selected))}
                removeRequest={removeRequest === key(selected)}
                onRemoveRequest={() => setRemoveRequest(null)}
                onModsRemoved={refreshOwnMods}
                onJoined={async () => onSettings(await api.getSettings())}
                onClose={() => {
                  setEnterFrom(undefined); // closing slides out to the right
                  wanted.current = null; // a live answer still on its way does not open it again
                  setSelected(null);
                }}
                note={settings.notes[key(selected)] ?? ''}
                friends={friendsOn.get(key(selected))}
                onSaveNote={async (text) => onSettings(await api.setServerNote(key(selected), text))}
                onDownloadStart={() => {
                  // Its mod states change now: the next click asks the server again instead of showing the old ones.
                  detailsCache.current.delete(key(selected));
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
                  onToggleFavorite={async () => onSettings(await api.toggleFavorite(offline.server))}
                  onRemoveRecent={async () => {
                    onSettings(await api.removeRecent(key(offline.server)));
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

/**
 * One server row. Memoised: a ping update or a hover only re-renders the rows whose values changed,
 * not all of them, so animations elsewhere (hover glide, dropdowns) stay smooth.
 */
const ServerRow = memo(function ServerRow({
  server: s,
  ping,
  favorite,
  active,
  opening,
  refreshing,
  download,
  note,
  wipe,
  speed,
  friends,
  unreachable,
  flash,
  lastPlayed,
  actions,
}: {
  server: BrowseServer;
  ping: number | null | undefined;
  favorite: boolean;
  active: boolean;
  opening: boolean;
  refreshing: boolean;
  /** Download progress of this server's mods in percent, null when none is running. */
  download: number | null;
  note: string | undefined;
  wipe: WipeInfo | undefined;
  speed: number | null;
  /** Names of Steam friends on this server. */
  friends: string[] | undefined;
  /** Why the server did not answer when it was last clicked; undefined while nothing failed. */
  unreachable: string | undefined;
  /** Show that message over the row right now (for a few seconds after the click). */
  flash: boolean;
  /** Played tab: when the server was last joined (null = unknown); undefined in the other tabs. */
  lastPlayed: number | null | undefined;
  actions: RowActions;
}) {
  const reduceMotion = useReducedMotion();
  const streamer = useStreamerMode();
  return (
    // Rows outside the view are not laid out or painted, so a list scrolled far down stays smooth.
    <li key={s.address} className="[content-visibility:auto] [contain-intrinsic-block-size:auto_57px]">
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
        {download !== null && (
          <span className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-accent/15" aria-hidden>
            <span className="block h-full bg-accent transition-[width] duration-500" style={{ width: `${download}%` }} />
          </span>
        )}
        {/* "Did not answer" lies over this row for a few seconds; nothing moves, and clicks still reach the row. */}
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
          className={`flex h-7 w-7 items-center justify-center cut-button hover:bg-bg/60 ${favorite ? 'text-accent' : 'text-muted/40 hover:text-muted'}`}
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
            <span className={`truncate ${unreachable ? 'text-muted' : ''}`} title={streamer.name(s.name)}>
              <ServerName real={s.name} />
            </span>
            <LockMark name={s.name} password={s.passwordProtected} />
            {s.suspect?.length ? <SuspectIcon reasons={s.suspect} /> : null}
            {friends && <FriendsMark names={friends} />}
            <SlotWatchMark address={s.address} />
            {download !== null && (
              // Narrow list without the Mods column: the progress sits next to the name instead.
              <span className="inline-flex shrink-0 items-center gap-1 font-ui text-[11px] text-accent tabular-nums @3xl:hidden" title={t('Mods of this server are downloading')}>
                <ArrowDownToLine className="size-3" aria-hidden />
                {download}%
              </span>
            )}
            {note && (
              <span className="shrink-0 text-xs text-accent" title={streamer.on ? t('Your note') : t('Your note: {note}', { note })}>
                ✎
              </span>
            )}
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted">
            <span className="font-mono"><ServerAddress real={s.address} /></span>
            <LastPlayedLine ms={lastPlayed} />
            <span className="@lg:hidden"> · {mapLabel(mapId(s.map))}</span>
            {s.perspective ? ` · ${s.perspective}` : ''}
            {/* Narrow list without the Time column: it stays in this line. */}
            {s.gameTime ? <span className="@4xl:hidden"> · {s.gameTime}</span> : null}
            <WipeHint info={wipe} />
          </span>
        </span>
        {lastPlayed !== undefined && <LastPlayedCell ms={lastPlayed} />}
        <span className={`min-w-0 font-mono text-[13px] ${MEDIUM_UP}`}>
          <span className="block truncate" title={mapLabel(mapId(s.map))}>
            {mapLabel(mapId(s.map))}
          </span>
          {/* Without the Mods column the "playable in" time stays here, under the map. */}
          <span className="block @3xl:hidden">
            <PlayableIn server={s} speed={speed} />
          </span>
        </span>
        <span className={`text-right font-mono text-[13px] tabular-nums text-muted ${TIME_ONLY}`} title={t('Time of day in the game world')}>
          {s.gameTime ?? '–'}
        </span>
        <span className="text-right">
          <PingValue ms={ping} />
        </span>
        <span className={`text-right ${WIDE_ONLY}`}>
          {download !== null ? <DownloadingBadge percent={download} /> : <ModsBadge server={s} />}
          {/* How soon the server is playable belongs to its mods. */}
          {download === null && (
            <span className="mt-1 flex justify-end">
              <PlayableIn server={s} speed={speed} />
            </span>
          )}
        </span>
        <span className="text-right font-mono text-[13px] tabular-nums">
          {s.players}/{s.maxPlayers}
          <FillBar players={s.players} max={s.maxPlayers} />
          <QueueMark count={s.queue} />
        </span>
        <button
          type="button"
          title={t('Refresh this server')}
          disabled={refreshing}
          onClick={(e) => {
            e.stopPropagation();
            actions.refresh(s);
          }}
          className="flex h-7 w-7 items-center justify-center cut-button text-muted opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 hover:bg-bg/60 hover:text-accent focus-visible:opacity-100 disabled:text-accent disabled:opacity-100"
        >
          <Turn on={refreshing}>
            <RefreshIcon size={15} />
          </Turn>
        </button>
      </div>
    </li>
  );
});


/** " · Wiped 2 days ago" in the row's second line; a wipe within the last week stands out. */
function WipeHint({ info }: { info: WipeInfo | undefined }) {
  if (!info) return null;
  return <span className={isFreshWipe(info) ? 'text-good' : undefined}> · {wipeLabel(info)}</span>;
}


/** Under the map name: how soon the player could be on this server, from the missing mods' size. */
function PlayableIn({ server: s, speed }: { server: BrowseServer; speed: number | null }) {
  if (s.missingMods === null || s.missingBytes === undefined) return null;
  if (s.missingMods === 0) {
    return (
      <span className="flex items-center gap-1 text-[11px] text-good" title={t('All mods installed, playable now')}>
        <PlayMark /> {t('now')}
      </span>
    );
  }
  if (s.missingBytes === null) return null;
  const seconds = downloadSeconds(s.missingBytes, speed);
  const size = formatBytes(s.missingBytes);
  if (seconds === null) {
    return (
      <span className="block truncate text-[11px] text-muted" title={t('{size} of mods to download. The time shows up after your first mod download.', { size })}>
        {t('{size} to load', { size })}
      </span>
    );
  }
  const long = seconds >= LONG_WAIT_SECONDS;
  return (
    <span className={`flex items-center gap-1 text-[11px] ${long ? 'text-warn' : 'text-muted'}`} title={t('Playable in {time} ({size} of mods to download)', { time: formatWait(seconds), size })}>
      {long ? <Clock className="size-3 shrink-0" aria-hidden /> : <PlayMark />}
      <span className="truncate">{formatWaitShort(seconds)}</span>
    </span>
  );
}

/** Mods cell of the server whose mods are downloading right now. */
function DownloadingBadge({ percent }: { percent: number }) {
  return (
    <span className="inline-flex flex-col items-end gap-1" title={t('Mods of this server are downloading')}>
      <span className="inline-flex items-center gap-1 font-ui text-[11px] text-accent tabular-nums">
        <ArrowDownToLine className="size-3" aria-hidden />
        {percent}%
      </span>
      <span className="block h-1 w-16 overflow-hidden rounded-full bg-line">
        <span className="block h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${percent}%` }} />
      </span>
    </span>
  );
}

/** All · Favorites · Played · Direct connect: which servers the list shows, independent of the filters. */
function ScopeTabs({
  value,
  onChange,
  counts,
}: {
  value: Scope;
  onChange: (v: Scope) => void;
  counts: { favorites: number; played: number; friends?: number };
}) {
  const tabs: ListTab<Scope>[] = [
    { id: 'all', label: t('All servers'), title: t('Every server') },
    { id: 'favorites', label: t('Favorites'), count: counts.favorites, title: t('Only your favorite servers') },
    { id: 'played', label: t('Played'), count: counts.played, title: t('Servers you joined before') },
    { id: 'friends', label: t('Friends'), count: counts.friends, title: t('Servers your Steam friends play on right now') },
    { id: 'direct', label: t('Direct connect'), title: t('Join by IP address, or a server running on this PC') },
  ];
  return <ListTabs tabs={tabs} value={value} onChange={onChange} label={t('Which servers')} />;
}

/**
 * A favorite or played server that is not in the server list right now (offline, wiping, or not
 * listed by Steam): greyed out, at the end of its tab. Clicking asks the server itself.
 */
function UnlistedRow({
  server: s,
  active,
  busy,
  favorite,
  onToggleFavorite,
  onOpen,
  lastPlayed,
}: {
  server: SavedServer;
  active: boolean;
  busy: boolean;
  favorite: boolean;
  onToggleFavorite: () => void;
  onOpen: () => void;
  lastPlayed: number | null | undefined;
}) {
  const address = key(s);
  const streamer = useStreamerMode();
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
          className={`flex h-7 w-7 items-center justify-center cut-button hover:bg-bg/60 ${favorite ? 'text-accent/50' : 'text-muted/30 hover:text-muted'}`}
        >
          <StarIcon />
        </button>
        <span className="min-w-0 opacity-50">
          <span className="flex items-center gap-2">
            {busy && <Spinner />}
            <span className="truncate" title={streamer.name(s.name ?? address)}>
              <ServerName real={s.name ?? address} />
            </span>
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted">
            <span className="font-mono"><ServerAddress real={address} /></span> · {t('offline?')}
            <LastPlayedLine ms={lastPlayed} />
          </span>
        </span>
        {lastPlayed !== undefined && <LastPlayedCell ms={lastPlayed} dim />}
        <span className={`font-mono text-[13px] text-muted/50 ${MEDIUM_UP}`}>–</span>
        <span className={`text-right font-mono text-[13px] text-muted/50 ${TIME_ONLY}`}>–</span>
        <span className="text-right text-muted/50">–</span>
        <span className={`text-right ${WIDE_ONLY}`}>
          <Badge>{t('Not listed')}</Badge>
        </span>
        <span className="text-right font-mono text-[13px] text-muted/50">–</span>
        <span />
      </div>
    </li>
  );
}

function ModsBadge({ server: s }: { server: BrowseServer }) {
  if (s.modCount === null) return <span className="text-xs text-muted">{s.modded ? t('mods ?') : ''}</span>;
  if (s.modCount === 0) return <Badge>{t('Vanilla')}</Badge>;
  if (s.missingMods === 0)
    return (
      <Badge tone="good" title={t('All {n} mods are installed', { n: s.modCount })}>
        {t('Ready')}
      </Badge>
    );
  return (
    <Badge tone="warn" title={t('{missing} of {n} mods missing', { missing: s.missingMods ?? 0, n: s.modCount })}>
      {s.missingMods}/{s.modCount}
    </Badge>
  );
}

function SortHeader({
  label,
  title,
  k,
  sort,
  onSort,
  align,
  hideArrows,
}: {
  label: ReactNode;
  title?: string;
  k: SortKey;
  sort: Sort;
  onSort: (k: SortKey) => void;
  align?: 'right';
  hideArrows?: boolean;
}) {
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


/** Warning sign after the name of a server that looks fake; the reasons show on hover. */
export function SuspectIcon({ reasons }: { reasons: string[] }) {
  return (
    <span className="shrink-0 text-warn" title={t('Suspicious: {reasons}', { reasons: reasons.map((r) => t(r)).join(' · ') })} role="img" aria-label={t('Suspicious: {reasons}', { reasons: reasons.map((r) => t(r)).join('. ') })}>
      <ShieldAlert className="size-3.5" aria-hidden />
    </span>
  );
}



function RefreshIcon({ size = 18 }: { size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" />
      <path d="M3 21v-5h5" />
      <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  );
}
