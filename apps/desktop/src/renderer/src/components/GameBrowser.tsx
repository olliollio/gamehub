import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react';
import { BadgeCheck, Copy, Gauge, Info, MapPin, Play, RefreshCw, RotateCcw, SearchX, Star, StarOff, Trash2, Users, WifiOff } from 'lucide-react';
import type { BrowseServer, ListSource, SavedServer, ServerDetails, ServerDiscord } from '../../../shared/ipc';
import { api } from '../lib/api';
import { locale, msg, t } from '../lib/i18n';
import { Fold } from './Fold';
import { PlayerChart } from './PlayerChart';
import { RestartAsk, RestartBadge } from './Restart';
import { SlotWatchButton, SlotWatchMark } from './SlotAlerts';
import { REGIONS, ipDataCredit, regionLabel } from '../lib/regions';
import { isWhitelistByName } from '../lib/access';
import { endLaunch, onNotice, startLaunch } from '../lib/launch';
import { restartSoon } from '../lib/restart';
import { unwatchSlot } from '../lib/slot-watch';
import { useStreamerMode } from '../lib/streamer-mode';
import { key, type CommonSortKey, type RowActions, type ServerBrowser, type Sort } from '../lib/useServerBrowser';
import { Badge, Button, Card, Chip, CloseButton, Notice, Spinner, StarIcon } from './ui';
import { Dropdown, type DropdownOption } from './Dropdown';
import { SortArrows } from './SortHeader';
import { SearchBar, type ActiveFilter } from './SearchBar';
import { useHoverGlide } from './HoverGlide';
import { LoadMore } from './LoadMore';
import { LockMark } from './LockMark';
import { QueueMark } from './QueueMark';
import { ListTabs, type ListTab } from './ListTabs';
import { showContextMenu } from './ContextMenu';
import { CopyAddress, DiscordButton, NoteField, ShareButton, TOOL_BUTTON } from './ServerPanel';
import { OfflinePanel } from './OfflinePanel';
import { DirectConnect } from './DirectConnect';
import { FriendsMark, FriendsNote } from './Friends';
import { NEXUS_EDITION } from '../lib/edition';
import { NameHeader, ServerListBox } from './NameColumn';
import { LastPlayedCell, LastPlayedLine, PLAYED_NARROW, PLAYED_WIDE } from './LastPlayed';
import { ServerAddress, ServerName, StreamerNote } from './StreamerMode';
import { Turn } from './Turn';

/**
 * The look the server browsers of Rust, 7 Days to Die, SCUM, Project Zomboid and ARK share
 * (2026-12-21): search with filter panel and chips, tabs, the list with its header, rows and
 * greyed-out saved servers, and the details column. State and logic: lib/useServerBrowser.ts.
 */

/** Columns that show from a medium / a wide list on (container queries). */
export const MEDIUM_UP = 'hidden @lg:block';
export const WIDE_ONLY = 'hidden @3xl:block';
export const NO_PING_ANSWER = msg('No answer to the ping. The server may be offline or restarting, or its query port is blocked.');
/** Ping tooltip where no answer does not mean offline (SCUM, ARK: many hosts drop pings). */
const NO_PING = msg('No answer to the ping. The server may be offline, or it does not answer pings.');

export const PING_LIMITS: Array<[string, string]> = [
  ['0', msg('Any ping')],
  ['50', msg('Ping ≤ 50 ms')],
  ['100', msg('Ping ≤ 100 ms')],
  ['150', msg('Ping ≤ 150 ms')],
  ['250', msg('Ping ≤ 250 ms')],
];
export const MIN_PLAYERS: Array<[string, string]> = [
  ['0', msg('Any players')],
  ['1', msg('1+ players')],
  ['5', msg('5+ players')],
  ['10', msg('10+ players')],
  ['20', msg('20+ players')],
];

/** Details column on open, close and server change, as in the DayZ browser. */
const SLIDE = 40;
const PANEL_SLIDE: Variants = {
  enter: (from: 'above' | 'below' | undefined) => (from ? { opacity: 0, x: 0, y: from === 'below' ? SLIDE : -SLIDE } : { opacity: 0, x: SLIDE * 1.5, y: 0 }),
  center: { opacity: 1, x: 0, y: 0, transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] } },
  exit: (from: 'above' | 'below' | undefined) => ({
    opacity: 0,
    ...(from ? { x: 0, y: from === 'below' ? -SLIDE : SLIDE } : { x: SLIDE * 1.5, y: 0 }),
    transition: { duration: 0.25, ease: [0.4, 0, 1, 1] },
  }),
};

export function opts<V extends string>(pairs: Array<[V, string]>): Array<DropdownOption<V>> {
  return pairs.map(([value, label]) => ({ value, label: t(label) }));
}

/** Translated label of a dropdown value. */
export const pairLabel = (pairs: Array<[string, string]>, v: string) => t(pairs.find(([k]) => k === v)?.[1] ?? v);

export function SortHeader<K extends string>({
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
  k: K | CommonSortKey;
  sort: Sort<K>;
  onSort: (k: K | CommonSortKey) => void;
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

/** A sortable column header that hides with its column ("medium" from @lg, "wide" from @3xl). */
export function ColumnHeader<K extends string>({ from, align = 'right', ...rest }: Omit<Parameters<typeof SortHeader<K>>[0], 'align'> & { from: 'medium' | 'wide'; align?: 'right' | 'left' }) {
  return (
    <span className={`hidden ${align === 'right' ? 'justify-end' : ''} ${from === 'medium' ? '@lg:flex' : '@3xl:flex'}`}>
      <SortHeader {...rest} align={align === 'right' ? 'right' : undefined} />
    </span>
  );
}

export function PingValue({ ms }: { ms: number | null | undefined }) {
  if (ms === undefined) return <span className="text-muted/50">…</span>;
  if (ms === null) return <span className="text-muted">–</span>;
  const tone = ms <= 60 ? 'text-good' : ms <= 120 ? 'text-muted' : ms <= 200 ? 'text-warn' : 'text-bad';
  return <span className={`font-mono text-[13px] tabular-nums ${tone}`}>{ms} ms</span>;
}

/** Thin bar under the player count: how full the server is (as in the DayZ list). */
export function FillBar({ players, max }: { players: number; max: number }) {
  if (max <= 0) return null;
  const share = Math.min(1, players / max);
  const tone = share >= 1 ? 'bg-bad' : share >= 0.9 ? 'bg-warn' : 'bg-fine/70';
  return (
    <span className="mt-1 ml-auto block h-1 w-full max-w-16 overflow-hidden rounded-full bg-line" aria-hidden>
      <span className={`block h-full rounded-full ${tone}`} style={{ width: `${Math.max(share * 100, players > 0 ? 4 : 0)}%` }} />
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Filters

/** Region by IP address, with the IP data's source at the bottom. */
export function RegionDropdown<K extends string>({
  b,
  value,
  onChange,
  counts,
}: {
  b: ServerBrowser<K>;
  value: string;
  onChange: (v: string) => void;
  counts: Map<string, number>;
}) {
  return (
    <Dropdown
      label={t('Region')}
      icon={MapPin}
      className="min-w-40 max-w-72"
      value={value}
      onChange={onChange}
      options={[
        { value: 'any', label: t('Any region') },
        ...REGIONS.filter((r) => counts.has(r.id)).map((r) => ({ value: r.id, label: t(r.label), meta: (counts.get(r.id) ?? 0).toLocaleString(locale()) })),
      ]}
      footer={<IpDataCredit source={b.list?.source} />}
    />
  );
}

/** Credit for the IP data behind regions and countries; opens its website. */
export function IpDataCredit({ source }: { source: ListSource | undefined }) {
  return (
    <button type="button" className="hover:text-accent" onClick={() => void api.openIpDataCredit(source ?? 'gamehub')}>
      {ipDataCredit(source)}
    </button>
  );
}

/** How many servers per region (`region` of the list row, by IP). */
export function regionCountsOf(servers: BrowseServer[] | undefined, regionOf: (s: BrowseServer) => string | null | undefined = (s) => s.region): Map<string, number> {
  const counts = new Map<string, number>();
  for (const s of servers ?? []) {
    const r = regionOf(s);
    if (r) counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  return counts;
}

/** Values of a field and how many servers have each, most first (versions, builds, maps). */
export function countsOf(servers: BrowseServer[] | undefined, valueOf: (s: BrowseServer) => string | null | undefined): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const s of servers ?? []) {
    const v = valueOf(s);
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

/** Chips of the filters every game has, after the game's own. */
export function commonActiveFilters<K extends string>(b: ServerBrowser<K>, players: Array<[string, string]> = MIN_PLAYERS): ActiveFilter[] {
  return [
    b.maxPing !== 0 && { key: 'ping', label: pairLabel(PING_LIMITS, String(b.maxPing)), clear: () => b.setMaxPing(0) },
    b.minPlayers !== 0 && { key: 'players', label: pairLabel(players, String(b.minPlayers)), clear: () => b.setMinPlayers(0) },
    b.hideFull && { key: 'full', label: t('Not full'), clear: () => b.setHideFull(false) },
    b.noPassword && { key: 'password', label: t('No password'), clear: () => b.setNoPassword(false) },
  ].filter((f): f is ActiveFilter => !!f);
}

/**
 * The filter panel: the game's dropdowns, then Ping and Players; below, Not full and No password,
 * the game's pills and "Clear all" (same order in every game).
 */
export function FilterPanel<K extends string>({
  b,
  dropdowns,
  chips,
  active,
  onReset,
  players = MIN_PLAYERS,
  password = true,
}: {
  b: ServerBrowser<K>;
  dropdowns: ReactNode;
  chips?: ReactNode;
  active: boolean;
  onReset: () => void;
  players?: Array<[string, string]>;
  /** Offers "No password", as long as the list knows which servers need one. */
  password?: boolean;
}) {
  return (
    <div className="flex flex-col gap-filter-gap">
      <div className={`flex flex-wrap items-center gap-2 ${b.pinFilters ? '' : 'pr-9'}`}>
        {dropdowns}
        <Dropdown label={t('Ping')} icon={Gauge} className="min-w-40 max-w-72" value={String(b.maxPing)} onChange={(v) => b.setMaxPing(Number(v))} options={opts(PING_LIMITS)} footer={t('Favorites, played servers and servers without a ping always stay in the list.')} />
        <Dropdown label={t('Players')} icon={Users} className="min-w-40 max-w-72" value={String(b.minPlayers)} onChange={(v) => b.setMinPlayers(Number(v))} options={opts(players)} />
      </div>
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        <Chip label={t('Not full')} title={t('Hide servers with no free slot')} checked={b.hideFull} onChange={b.setHideFull} />
        {password && b.passwordsKnown && <Chip label={t('No password')} title={t('Hide servers that need a password')} checked={b.noPassword} onChange={b.setNoPassword} />}
        {chips}
        {active && (
          <Button variant="secondary" className="ml-auto" onClick={onReset} title={t('Turn all filters off')}>
            <Trash2 className="size-4" aria-hidden />
            {t('Clear all')}
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The page

/** What a game's details column gets from the browser. */
export interface PanelProps {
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
  /** Region by IP address, from the list row. */
  region: string | null | undefined;
  /** Where the list came from: names the IP data's source next to the region. */
  listSource: ListSource | undefined;
  /** The list's row of this server, when it is listed. */
  listed: BrowseServer | undefined;
  game: ServerBrowser['game'];
  onClose: () => void;
}

/** What a game's row gets from the browser (the row adds what it needs from its own data). */
export interface RowProps {
  server: BrowseServer;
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
  /** Played tab: when the server was last joined (null = unknown); undefined in the other tabs. */
  lastPlayed: number | null | undefined;
  actions: RowActions;
}

export function GameBrowserPage<K extends string>({
  b,
  gameName,
  activeFilters,
  filtersActive,
  onReset,
  filters,
  grid,
  columns,
  unlistedCells,
  unlistedBadgeAt,
  renderRow,
  renderPanel,
  listInfo,
}: {
  b: ServerBrowser<K>;
  /** Name in texts such as "Friends playing {game}". */
  gameName: string;
  activeFilters: ActiveFilter[];
  filtersActive: boolean;
  onReset: () => void;
  filters: ReactNode;
  /** Grid classes of header and rows. */
  grid: string;
  /** Header cells of the game's columns (between Name and Ping). */
  columns: ReactNode;
  /** Class names of the game's columns, for the greyed-out rows of saved servers. */
  unlistedCells: string[];
  /** Which of those columns says "Not listed" (default: the last). */
  unlistedBadgeAt?: number;
  renderRow: (props: RowProps) => ReactNode;
  renderPanel: (props: PanelProps) => ReactNode;
  /** Shown before "{n} servers" above the list (Rust: next force wipe). */
  listInfo?: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const rowGlide = useHoverGlide<HTMLDivElement>();
  const streamer = useStreamerMode();
  const { list, scope, filtered, selected, offline, shown, settings, onSettings } = b;
  const tabs: ListTab<typeof scope>[] = [
    { id: 'all', label: t('All servers'), title: t('Every server') },
    { id: 'favorites', label: t('Favorites'), count: b.scopeCounts.favorites, title: t('Only your favorite servers') },
    { id: 'played', label: t('Played'), count: b.scopeCounts.played, title: t('Servers you joined before') },
    { id: 'friends', label: t('Friends'), count: b.scopeCounts.friends, title: t('Servers your Steam friends play on right now') },
    ...(b.directConnect ? [{ id: 'direct' as const, label: t('Direct connect'), title: t('Join a server by its IP address') }] : []),
  ];
  const direct = scope === 'direct';
  const directServer = selected && b.directFound === key(selected) ? selected : null;
  const unlistedHere = b.unlistedHere;

  return (
    <div className="flex h-full flex-col gap-4 p-5">
      <SearchBar
        value={b.search}
        onChange={b.setSearch}
        activeFilters={activeFilters}
        onClearAll={onReset}
        filters={filters}
        pinned={b.pinFilters}
        onPinnedChange={b.setPinFilters}
        actions={
          <button
            type="button"
            onClick={b.load}
            disabled={b.loading}
            title={t('Reload server list')}
            aria-label={t('Reload server list')}
            className="flex w-14 shrink-0 items-center justify-center cut-box bg-panel text-muted transition-colors hover:bg-chip-on hover:text-chip-text-on disabled:opacity-50"
          >
            {b.loading ? <Spinner /> : <RefreshCw className="size-[18px]" strokeWidth={2.2} aria-hidden />}
          </button>
        }
      />
      {b.error && <Notice tone="bad">{t(b.error)}</Notice>}
      {b.openError && !direct && <Notice tone="bad">{streamer.error(b.openError)}</Notice>}

      <div className="mt-3 flex min-h-0 flex-1 flex-col">
        <div className="flex items-end gap-4 font-ui text-[11px] uppercase tracking-wide text-muted">
          <ListTabs tabs={tabs} value={scope} onChange={b.setScope} label={t('Which servers')} />
          {list && !direct && (
            <span className="ml-auto shrink-[100] pb-2 text-right">
              {listInfo}
              {t('{n} servers', { n: filtered.length })}
              <span className="max-2xl:hidden"> · {t('{n} players online', { n: b.totalPlayers })}</span>
              {b.loadedAt && (
                <span className="max-2xl:hidden">{` · ${t('updated {time}', { time: new Date(b.loadedAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })}`}</span>
              )}
            </span>
          )}
        </div>
        <div className="@container/cols relative flex min-h-0 flex-1 gap-5">
          <ServerListBox grid={grid} played={scope === 'played'}>
              {direct ? (
                <DirectConnect
                  game={b.game}
                  loading={b.directLoading}
                  error={b.directError}
                  onQuery={(address, queryPort) => void b.openDirect(address, queryPort)}
                  found={directServer}
                  onJoin={() => directServer && b.setAutoJoin(key(directServer))}
                />
              ) : (
                <>
                  <div className={`${grid} h-list-head shrink-0 overflow-hidden border-b border-line px-4 font-ui text-[13px] text-muted [scrollbar-gutter:stable]`}>
                    <SortHeader label={<StarIcon />} title={t('Favorites first')} k="fav" sort={b.sort} onSort={b.toggleSort} hideArrows />
                    <NameHeader>
                      <SortHeader label={t('Name')} k="name" sort={b.sort} onSort={b.toggleSort} />
                      {scope === 'played' && (
                        <span className={PLAYED_NARROW}>
                          <SortHeader label={t('Last played')} title={t('When you last joined the server')} k="played" sort={b.sort} onSort={b.toggleSort} />
                        </span>
                      )}
                    </NameHeader>
                    {scope === 'played' && (
                      <span className={PLAYED_WIDE}>
                        <SortHeader label={t('Last played')} title={t('When you last joined the server')} k="played" sort={b.sort} onSort={b.toggleSort} />
                      </span>
                    )}
                    {columns}
                    <SortHeader label={t('Ping')} k="ping" sort={b.sort} onSort={b.toggleSort} align="right" />
                    <SortHeader label={t('Players')} k="players" sort={b.sort} onSort={b.toggleSort} align="right" />
                    <span />
                  </div>
                  <div ref={b.scroller} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
                    {scope === 'friends' && (
                      <FriendsNote game={gameName} view={b.friends} elsewhere={b.friendsElsewhere} onEnable={async () => onSettings(await api.updateSettings({ showFriends: true }))} />
                    )}
                    {!list ? (
                      <div className="flex items-center gap-2 p-5 text-muted">
                        {b.loading ? (
                          <>
                            <Spinner /> {t('Loading servers…')}
                          </>
                        ) : (
                          t('No server list.')
                        )}
                      </div>
                    ) : scope === 'friends' && filtered.length === 0 ? null : filtered.length === 0 && unlistedHere.length === 0 ? (
                      <EmptyList b={b} filtersActive={filtersActive} onReset={onReset} />
                    ) : (
                      <div ref={rowGlide.ref} {...rowGlide.handlers} className="relative">
                        {rowGlide.highlight}
                        <ul>
                          {filtered.slice(0, b.limit).map((s) =>
                            renderRow({
                              server: s,
                              ping: b.pings[s.address],
                              favorite: b.favoriteSet.has(s.address),
                              active: shown === s.address,
                              opening: b.opening === s.address,
                              refreshing: b.refreshing.has(s.address),
                              note: settings.notes[s.address],
                              friends: b.friendsOn.get(s.address),
                              unreachable: b.unreachable[s.address] ?? (b.silentIsOffline && b.pings[s.address] === null ? NO_PING_ANSWER : undefined),
                              flash: b.flash === s.address,
                              lastPlayed: scope === 'played' ? (b.lastPlayed.get(s.address) ?? null) : undefined,
                              actions: b.rowActions,
                            }),
                          )}
                          {unlistedHere.map((s) => (
                            <UnlistedRow
                              key={key(s)}
                              grid={grid}
                              cells={unlistedCells}
                              badgeAt={unlistedBadgeAt}
                              server={s}
                              active={shown === key(s)}
                              busy={b.opening === key(s)}
                              favorite={b.favoriteSet.has(key(s))}
                              onToggleFavorite={() => void b.toggleFavorite(s)}
                              onOpen={() => void b.openSaved(s)}
                              lastPlayed={scope === 'played' ? s.lastJoined || null : undefined}
                            />
                          ))}
                        </ul>
                      </div>
                    )}
                    {filtered.length > b.limit && <LoadMore limit={b.limit} onMore={b.showMore} />}
                  </div>
                </>
              )}
          </ServerListBox>
          <AnimatePresence mode="wait" initial={false} custom={b.enterFrom}>
            {(selected || offline) && (
              <motion.div
                key={shown}
                custom={b.enterFrom}
                variants={reduceMotion ? undefined : PANEL_SLIDE}
                initial="enter"
                animate="center"
                exit="exit"
                className="absolute inset-y-0 right-0 z-20 flex w-[min(26rem,92%)] flex-col cut-box shadow-(--shadow-overlay) @5xl/cols:static @5xl/cols:w-[clamp(360px,45%,480px)] @5xl/cols:shrink-0 @5xl/cols:shadow-none"
              >
                {selected ? (
                  renderPanel({
                    server: selected,
                    isFavorite: b.favoriteSet.has(key(selected)),
                    onToggleFavorite: () => void b.toggleFavorite(selected),
                    onRefresh: () => {
                      void b.open(key(selected), selected.queryPort, true);
                      if (b.listedRow) void b.refreshOne(b.listedRow);
                    },
                    updating: b.updating === key(selected),
                    unreachable: b.unreachable[key(selected)],
                    autoJoin: b.autoJoin === key(selected),
                    onAutoJoin: () => b.setAutoJoin(null),
                    onJoined: async () => onSettings(await api.getSettings()),
                    note: settings.notes[key(selected)] ?? '',
                    onSaveNote: async (text) => onSettings(await api.setServerNote(key(selected), text)),
                    friends: b.friendsOn.get(key(selected)),
                    region: b.listedRow?.region,
                    listSource: list?.source,
                    listed: b.listedRow,
                    game: b.game,
                    onClose: b.closeDetails,
                  })
                ) : offline ? (
                  <OfflinePanel
                    server={offline.server}
                    error={offline.error}
                    busy={b.opening === key(offline.server)}
                    isFavorite={b.favoriteSet.has(key(offline.server))}
                    isRecent={b.recentSet.has(key(offline.server))}
                    onRetry={() => void b.openSaved(offline.server)}
                    onToggleFavorite={() => void b.toggleFavorite(offline.server)}
                    onRemoveRecent={async () => {
                      onSettings(await api.removeRecent(key(offline.server), b.game));
                      b.setOffline(null);
                    }}
                    note={settings.notes[key(offline.server)] ?? ''}
                    onSaveNote={async (text) => onSettings(await api.setServerNote(key(offline.server), text))}
                    onClose={() => {
                      b.setEnterFrom(undefined);
                      b.setOffline(null);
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

function EmptyList<K extends string>({ b, filtersActive, onReset }: { b: ServerBrowser<K>; filtersActive: boolean; onReset: () => void }) {
  const searching = !!b.search.trim();
  return (
    <div className="flex flex-col items-center gap-3 px-5 py-16 text-center">
      <SearchX className="size-8 text-muted/60" aria-hidden />
      <div className="text-ink">
        {searching || filtersActive
          ? t('No servers match your filters.')
          : b.scope === 'favorites'
            ? t('No favorites yet. Click the star next to a server to add it.')
            : b.scope === 'played'
              ? t('Servers you join through GameHub show up here.')
              : t('The server list is empty.')}
      </div>
      {(searching || filtersActive) && (
        <div className="flex flex-wrap justify-center gap-2">
          {filtersActive && (
            <Button variant="primary" onClick={onReset}>
              <RotateCcw className="size-4" aria-hidden />
              {t('Reset filter')}
            </Button>
          )}
          {searching && <Button onClick={() => b.setSearch('')}>{t('Clear search')}</Button>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Rows

/**
 * One server row: star, name with its marks, a second line, the game's columns (`children`),
 * ping, players and the refresh button. Wrap it in a memoised row of the game, so ping updates
 * only re-render the rows whose values changed.
 */
export function ServerRow({
  grid,
  server: s,
  ping,
  favorite,
  active,
  opening,
  refreshing,
  note,
  friends,
  unreachable,
  flash,
  lastPlayed,
  actions,
  whitelist,
  nameMarks,
  subline,
  children,
}: RowProps & {
  grid: string;
  /** The game says the server has a whitelist (Project Zomboid); else the name tells. */
  whitelist?: boolean | null;
  /** More marks after the name's (SCUM, ARK: official server). */
  nameMarks?: ReactNode;
  /** Second line, after the address. */
  subline?: ReactNode;
  /** The game's columns. */
  children: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const streamer = useStreamerMode();
  return (
    // Rows outside the view are not laid out or painted, so a list scrolled far down stays smooth.
    <li className="[content-visibility:auto] [contain-intrinsic-block-size:auto_57px]">
      <div
        role="button"
        tabIndex={0}
        data-glide
        onClick={() => actions.open(s)}
        onContextMenu={(e) => actions.menu(e, s)}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && actions.open(s)}
        className={`${grid} group relative w-full cursor-pointer border-b border-line/60 px-4 py-2 text-left text-sm outline-none focus-visible:bg-panel-2 ${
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
            <LockMark name={s.name} password={s.passwordProtected} whitelist={whitelist} />
            {note && (
              <span className="shrink-0 text-xs text-accent" title={streamer.on ? t('Your note') : t('Your note: {note}', { note })}>
                ✎
              </span>
            )}
            {friends && <FriendsMark names={friends} />}
            <SlotWatchMark address={s.address} />
            {nameMarks}
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted">
            <span className="font-mono"><ServerAddress real={s.address} /></span>
            <LastPlayedLine ms={lastPlayed} />
            {subline}
          </span>
        </span>
        {lastPlayed !== undefined && <LastPlayedCell ms={lastPlayed} />}
        {children}
        <span className="text-right" title={ping === null && !unreachable ? t(NO_PING) : undefined}>
          <PingValue ms={ping} />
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
            <RefreshCw className="size-[15px]" strokeWidth={2.2} aria-hidden />
          </Turn>
        </button>
      </div>
    </li>
  );
}

/** A favorite or played server that is not in the list right now: greyed out at the end of its tab. */
function UnlistedRow({
  grid,
  cells,
  badgeAt = cells.length - 1,
  server: s,
  active,
  busy,
  favorite,
  onToggleFavorite,
  onOpen,
  lastPlayed,
}: {
  grid: string;
  cells: string[];
  badgeAt?: number;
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
            ...(s.name ? [{ label: t('Copy name'), icon: Copy, onSelect: () => void navigator.clipboard.writeText(s.name!) }] : []),
          ])
        }
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpen()}
        title={t('Not in the server list right now (offline?). Click to ask the server directly.')}
        className={`${grid} relative w-full cursor-pointer border-b border-line/60 px-4 py-2 text-left text-sm outline-none focus-visible:bg-panel-2 ${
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
        {cells.map((cls, i) =>
          i === badgeAt ? (
            <span key={i} className={cls}>
              <Badge>{t('Not listed')}</Badge>
            </span>
          ) : (
            <span key={i} className={`${cls} text-muted/50`}>
              –
            </span>
          ),
        )}
        <span className="text-right text-muted/50">–</span>
        <span className="text-right font-mono text-[13px] text-muted/50">–</span>
        <span />
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------------------------
// Details column

export type Fact = [string, ReactNode, string?];

/** What a Join did; a message shows above the button. */
export interface JoinResult {
  ok: boolean;
  message?: { tone: 'good' | 'bad'; text: string };
  /** What the player has to do in the game; shows on the launch screen (SCUM, ARK). A msg() text. */
  hint?: string;
}

/**
 * Details column of a server, built like DayZ's: star, refresh and share on top, name, address
 * and badges, the game's facts, its extra parts (`children`), the note; at the bottom the game's
 * hints (`footer`), a warning when the server did not answer, and Join with the Discord button.
 */
export function DetailsPanel({
  server,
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
  region,
  listSource,
  listed,
  game,
  onClose,
  badges,
  whitelist,
  facts,
  top,
  children,
  footer,
  discord,
  join,
}: PanelProps & {
  /** The game's badges, after players, ping, friends and region. */
  badges?: ReactNode;
  /** The game says the server has a whitelist (Project Zomboid); else the name tells. */
  whitelist?: boolean | null;
  facts: Fact[];
  /** Above the facts, folds in with them (Rust: map picture). Streamer mode leaves it out. */
  top?: ReactNode;
  /** Below the facts (description, mod names). Streamer mode leaves it out. */
  children?: ReactNode;
  /** Hints above the Join button. */
  footer?: ReactNode;
  /** The server's Discord: from the list, else an invite in its texts. */
  discord?: ServerDiscord | null;
  join: () => Promise<JoinResult>;
}) {
  const address = key(server);
  const streamer = useStreamerMode();
  const [joining, setJoining] = useState(false);
  const [message, setMessage] = useState<{ tone: 'good' | 'warn' | 'bad'; text: string } | null>(null);
  /** The server is about to restart: ask before joining. */
  const [askRestart, setAskRestart] = useState(false);
  useEffect(() => {
    setMessage(null);
    setAskRestart(false);
  }, [address]);

  async function runJoin(restartConfirmed = false) {
    setMessage(null);
    const ask = !restartConfirmed && restartSoon(listed) !== null;
    setAskRestart(ask);
    if (ask) return;
    setJoining(true);
    // Already running: the game only gets the new server, there is no start to show (and none to cancel).
    const running = (await api.getGameStatus(game).catch(() => null))?.running ?? false;
    const start = { game, address, name: server.name };
    if (!running) startLaunch({ ...start, phase: 'joining' });
    const result = await join();
    setJoining(false);
    setMessage(result.message ?? null);
    if (!result.ok) return endLaunch();
    if (!running) startLaunch({ ...start, phase: 'starting', hint: result.hint });
    unwatchSlot(address);
    onJoined();
  }
  useEffect(() => onNotice(address, (notice) => notice.kind === 'message' && setMessage({ tone: notice.tone, text: notice.text })), [address]);

  // Right-click "Join server": joins once the details are open.
  useEffect(() => {
    if (!autoJoin) return;
    onAutoJoin();
    void runJoin();
  }, [autoJoin]); // eslint-disable-line react-hooks/exhaustive-deps

  const byName = isWhitelistByName(server.name);
  const hasWhitelist = whitelist ?? (byName ? true : null);
  const discordShown = discord === undefined ? server.discord : discord;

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
              <Turn on={updating} accent>
                <RefreshCw className="size-4" aria-hidden />
              </Turn>
            </button>
            {!NEXUS_EDITION && <ShareButton address={address} game={game} />}
            <CloseButton onClick={onClose} className="ml-auto" />
          </div>
          <div className="px-5 pt-4 pb-5">
            <h2 className="line-clamp-3 font-display text-lg leading-snug font-semibold break-words select-text" title={streamer.name(server.name)}>
              <ServerName real={server.name} />
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
              <CopyAddress address={address} />
              <Badge tone={server.players >= server.maxPlayers ? 'warn' : 'muted'}>
                {t('{players}/{max} players', { players: server.players, max: server.maxPlayers })}
                {server.queue ? ` · ${t('{n} in queue', { n: server.queue })}` : ''}
              </Badge>
              <Badge>{server.pingMs > 0 ? `${server.pingMs} ms` : server.preview ? '… ms' : t('no ping')}</Badge>
              {friends?.length ? (
                <Badge tone="accent" title={streamer.on ? undefined : t('Friends here: {names}', { names: friends.join(', ') })}>
                  <Users className="mr-1 size-3" aria-hidden />
                  {friends.length === 1 ? streamer.friends(friends) : t('{n} friends', { n: friends.length })}
                </Badge>
              ) : null}
              {region && <Badge title={`${t('Server region, going by its IP address')} · ${ipDataCredit(listSource)}`}>{regionLabel(region)}</Badge>}
              {badges}
              <RestartBadge plan={listed} />
              {server.passwordProtected && <Badge tone="warn">{t('Password')}</Badge>}
              {hasWhitelist && (
                <Badge tone="warn" title={whitelist ? undefined : t('Whitelist (going by the server name)')}>
                  {t('Whitelist')}
                </Badge>
              )}
            </div>
          </div>
        </header>
        {listed?.listId !== undefined && <PlayerChart game={game} listId={listed.listId} />}
        {facts.length > 0 && (
          <Fold id="info" title={t('Server info')}>
            {!streamer.on && top}
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2.5 px-5 pb-5 text-sm">
              {facts.map(([name, value, help]) => (
                <div key={name} className="contents">
                  <dt className="text-muted" title={help}>
                    {name}
                  </dt>
                  <dd className="truncate font-mono text-[13px]" title={typeof value === 'string' ? value : undefined}>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </Fold>
        )}
        {streamer.on ? (
          <StreamerNote />
        ) : (
          <>
            {children}
            <div className="border-t border-line px-5 py-4">
              <NoteField note={note} onSave={onSaveNote} collapsible />
            </div>
          </>
        )}
      </div>
      <footer className="shrink-0 space-y-3 border-t border-line p-5">
        {footer}
        {unreachable && !updating && <Notice tone="warn">{t(unreachable)} {t('These details may be out of date, and joining may fail. Refresh to try again.')}</Notice>}
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        {askRestart && <RestartAsk plan={listed} onCancel={() => setAskRestart(false)} onJoin={() => void runJoin(true)} />}
        <SlotWatchButton game={game} server={server} />
        <div className="flex gap-2">
          <Button variant="primary" className="flex-1 whitespace-nowrap" disabled={joining} onClick={() => void runJoin()}>
            {joining ? <Spinner /> : <Play className="size-4" aria-hidden />}
            {t('Join server')}
          </Button>
          {discordShown && <DiscordButton code={discordShown.code} name={discordShown.name} />}
        </div>
      </footer>
    </Card>
  );
}

/** Join that hands the server to Steam (Rust, 7 Days to Die, Project Zomboid). */
export async function steamJoin(server: ServerDetails, game: PanelProps['game'], started: string, password?: string): Promise<JoinResult> {
  const result = await api.joinServer({ host: server.host, port: server.port, queryPort: server.queryPort, name: server.name, modIds: [], password }, game);
  if (!result.ok) return { ok: false, message: { tone: 'bad', text: t(result.error) } };
  return { ok: true, message: { tone: 'good', text: t(started) } };
}

/** Check mark after the name of a server the game's makers run. */
export function OfficialMark({ title }: { title: string }) {
  return (
    <span className="shrink-0 text-accent" title={title}>
      <BadgeCheck className="size-3.5" aria-label={t('Official')} />
    </span>
  );
}
