import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { BadgeCheck, ClipboardCheck, Copy, Map as MapIcon, Monitor, Tag } from 'lucide-react';
import { DEFAULT_ARK_FILTER, arkCrossplay, arkJoinCommand, isDefaultArkFilter, matchesArkFilter, type ArkFilter, type ArkPlatform, type ArkServerInfo } from '@gamehub/games';
import type { BrowseServer, Settings } from '../../../shared/ipc';
import { api } from '../lib/api';
import { locale, msg, t } from '../lib/i18n';
import { useStreamerMode } from '../lib/streamer-mode';
import { ServerAddress } from '../components/StreamerMode';
import { regionLabel } from '../lib/regions';
import { Badge, Chip, Input, Notice } from '../components/ui';
import { PvpDropdown, pvpChoiceLabel } from '../components/PvpDropdown';
import { Dropdown } from '../components/Dropdown';
import type { ActiveFilter } from '../components/SearchBar';
import { PuzzleUpright } from '../components/icons';
import { TOOL_BUTTON } from '../components/ServerPanel';
import { isFreshWipe, parseWipe, wipeLabel, type WipeInfo } from '../lib/wipe';
import { useSavedFilter } from '../lib/saved-filters';
import { key, useServerBrowser, type SortValue } from '../lib/useServerBrowser';
import {
  ColumnHeader,
  DetailsPanel,
  FilterPanel,
  GameBrowserPage,
  MEDIUM_UP,
  OfficialMark,
  RegionDropdown,
  ServerRow,
  WIDE_ONLY,
  commonActiveFilters,
  countsOf,
  opts,
  pairLabel,
  regionCountsOf,
  type Fact,
  type PanelProps,
  type RowProps,
} from '../components/GameBrowser';

/**
 * ARK: Survival Ascended server browser, built like the other games' (components/GameBrowser.tsx).
 * ASA servers are on Epic Online Services and cannot be asked by address, so everything comes from
 * LauncherDB's list (official servers and Nitrado-hosted community servers): map, PvE/PvP,
 * platforms, cluster, in-game day, mod count. ASA has no way to be told to join a server from
 * outside: Join starts ARK through Steam and copies "open ip:port" for the in-game console.
 */

type SortKey = 'map' | 'mode' | 'day';
const DEFAULT_DIR: Record<SortKey, 1 | -1> = { map: 1, mode: 1, day: 1 };

/** Narrow: name, ping, players. Medium: + map. Wide: + PvE/PvP and in-game day. */
const GRID =
  'server-columns grid grid-cols-[28px_minmax(0,1fr)_64px_80px_28px] items-center gap-2 @lg:grid-cols-[28px_minmax(0,1fr)_120px_64px_80px_28px] @3xl:grid-cols-[28px_minmax(0,4fr)_var(--played-col,)_140px_56px_64px_64px_96px_32px] @3xl:gap-3';

const KINDS: Array<[ArkFilter['kind'], string]> = [
  ['any', msg('Official + community')],
  ['official', msg('Official servers')],
  ['community', msg('Community servers')],
];
const MOD_KINDS: Array<[ArkFilter['mods'], string]> = [
  // Same words and order as DayZ's mods dropdown (Olli, 2026-12-22).
  ['any', msg('Modded + vanilla')],
  ['modded', msg('Modded')],
  ['vanilla', msg('Vanilla')],
];
const PLATFORMS: Array<[ArkFilter['platform'], string]> = [
  ['any', msg('Any platform')],
  ['crossplay', msg('Crossplay')],
  ['pc', msg('PC only')],
];
const MODE_HELP = { pve: msg('Players cannot kill each other'), pvp: msg('Players can kill each other') };
const CROSSPLAY_HELP = msg('Players on consoles or the Xbox app can join too');
const PLATFORM_LABELS: Record<ArkPlatform, string> = { PC: msg('PC (Steam)'), WINGDK: msg('PC (Xbox app)'), XSX: msg('Xbox'), PS5: msg('PlayStation') };

/**
 * A world below this in-game day counts as fresh (Olli, 2026-12-19): ASA's day counter starts at 1
 * with a new save, so a low day means a new world or a wipe. At the default speed a day takes
 * about an hour, so day 30 is roughly the first day or two.
 */
const FRESH_DAYS = 30;
const DAY_HELP = msg('Days passed in the game world. Below day 30 the world is new (fresh wipe).');
const isNewWorld = (a: ArkServerInfo | null | undefined) => a?.day != null && a.day < FRESH_DAYS;
/** New world going by the in-game day, or a wipe within 7 days going by the server name. */
const isFresh = (a: ArkServerInfo | null | undefined, wipe: WipeInfo | null) => isNewWorld(a) || isFreshWipe(wipe);

const modeShort = (a: ArkServerInfo | null | undefined) => (a?.pve == null ? null : a.pve ? t('PvE') : t('PvP'));
const modeHelp = (a: ArkServerInfo | null | undefined) => (a?.pve == null ? undefined : t(a.pve ? MODE_HELP.pve : MODE_HELP.pvp));

function sortValue(s: BrowseServer, k: SortKey): SortValue {
  if (k === 'map') return s.map ? s.map.toLowerCase() : null;
  if (k === 'mode') return s.ark?.pve == null ? null : s.ark.pve ? 'pve' : 'pvp';
  return s.ark?.day ?? null;
}
const searchAlso = (s: BrowseServer) => s.map;

export function ArkBrowsePage({ settings, onSettings, active = true }: { settings: Settings; onSettings: (s: Settings) => void; /** On screen (this game chosen, Browse open). */ active?: boolean }) {
  const [filter, setFilter] = useSavedFilter<ArkFilter>('asa', 'filter', DEFAULT_ARK_FILTER);
  const [freshWipe, setFreshWipe] = useSavedFilter('asa', 'freshWipe', false);
  const set = <K extends keyof ArkFilter>(k: K) => (v: ArkFilter[K]) => setFilter((f) => ({ ...f, [k]: v }));
  const matches = useCallback(
    (s: BrowseServer) => (!freshWipe || isFresh(s.ark, parseWipe(s.name))) && matchesArkFilter({ info: s.ark, map: s.map, region: s.region, version: s.version }, filter),
    [filter, freshWipe],
  );
  const b = useServerBrowser<SortKey>({
    game: 'asa',
    settings,
    onSettings,
    active,
    favorites: settings.asaFavorites,
    recent: settings.asaRecent,
    matches,
    sortValue,
    defaultDir: DEFAULT_DIR,
    searchAlso,
    // No ping answer does not mean offline here (some hosts drop pings), so those rows stay in place.
    silentIsOffline: false,
  });
  const filtersActive = !isDefaultArkFilter(filter) || freshWipe || b.commonActive;
  const resetFilters = () => {
    setFilter(DEFAULT_ARK_FILTER);
    setFreshWipe(false);
    b.resetCommon();
  };

  const servers = b.list?.servers;
  const regionCounts = useMemo(() => regionCountsOf(servers), [servers]);
  /** Maps of the servers, most servers first. */
  const mapCounts = useMemo(() => countsOf(servers, (s) => s.map).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), [servers]);
  /** Game versions the servers run, most servers first ("103.5"). */
  const versionCounts = useMemo(() => countsOf(servers, (s) => s.version), [servers]);

  const activeFilters: ActiveFilter[] = [
    filter.map !== 'any' && { key: 'map', label: filter.map, clear: () => set('map')('any') },
    filter.mode !== 'any' && { key: 'mode', label: pvpChoiceLabel(filter.mode), clear: () => set('mode')('any') },
    filter.kind !== 'any' && { key: 'kind', label: pairLabel(KINDS, filter.kind), clear: () => set('kind')('any') },
    filter.mods !== 'any' && { key: 'mods', label: pairLabel(MOD_KINDS, filter.mods), clear: () => set('mods')('any') },
    filter.platform !== 'any' && { key: 'platform', label: pairLabel(PLATFORMS, filter.platform), clear: () => set('platform')('any') },
    filter.version !== 'any' && { key: 'version', label: t('Version {v}', { v: filter.version }), clear: () => set('version')('any') },
    filter.region !== 'any' && { key: 'region', label: regionLabel(filter.region), clear: () => set('region')('any') },
    ...commonActiveFilters(b),
    freshWipe && { key: 'wipe', label: t('Fresh wipe'), clear: () => setFreshWipe(false) },
  ].filter((f): f is ActiveFilter => !!f);

  const filters = (
    <FilterPanel
      b={b}
      active={filtersActive}
      onReset={resetFilters}
      dropdowns={
        <>
          <Dropdown
            label={t('Map')}
            icon={MapIcon}
            className="min-w-44 max-w-72"
            value={filter.map}
            onChange={set('map')}
            options={[{ value: 'any', label: t('Any map') }, ...mapCounts.map(([m, n]) => ({ value: m, label: m, meta: n.toLocaleString(locale()) }))]}
          />
          <PvpDropdown value={filter.mode} onChange={set('mode')} />
          <Dropdown label={t('Server type')} icon={BadgeCheck} className="min-w-44 max-w-72" value={filter.kind} onChange={set('kind')} options={opts(KINDS)} />
          <Dropdown label={t('Mods')} icon={PuzzleUpright} className="min-w-44 max-w-72" value={filter.mods} onChange={set('mods')} options={opts(MOD_KINDS)} />
          <Dropdown label={t('Platform')} icon={Monitor} className="min-w-40 max-w-72" value={filter.platform} onChange={set('platform')} options={opts(PLATFORMS)} />
          <Dropdown
            label={t('Version')}
            icon={Tag}
            className="min-w-40 max-w-72"
            value={filter.version}
            onChange={set('version')}
            options={[{ value: 'any', label: t('Any version') }, ...versionCounts.map(([v, n]) => ({ value: v, label: `V ${v}`, meta: n.toLocaleString(locale()) }))]}
          />
          <RegionDropdown b={b} value={filter.region} onChange={set('region')} counts={regionCounts} />
        </>
      }
      chips={<Chip label={t('Fresh wipe')} title={t('New world (in-game day below 30), or wiped within the last 7 days going by the server name')} checked={freshWipe} onChange={setFreshWipe} />}
    />
  );

  return (
    <GameBrowserPage
      b={b}
      gameName="ARK"
      activeFilters={activeFilters}
      filtersActive={filtersActive}
      onReset={resetFilters}
      filters={filters}
      grid={GRID}
      columns={
        <>
          <ColumnHeader from="medium" align="left" label={t('Map')} k="map" sort={b.sort} onSort={b.toggleSort} />
          <ColumnHeader from="wide" label={t('Mode')} title={t('PvE: players cannot kill each other. PvP: they can.')} k="mode" sort={b.sort} onSort={b.toggleSort} />
          <ColumnHeader from="wide" label={t('Day')} title={t(DAY_HELP)} k="day" sort={b.sort} onSort={b.toggleSort} />
        </>
      }
      unlistedCells={[MEDIUM_UP, `text-right ${WIDE_ONLY}`, `text-right ${WIDE_ONLY}`]}
      unlistedBadgeAt={0}
      renderRow={(p) => <ArkRow key={p.server.address} {...p} />}
      renderPanel={(p) => <ArkPanel {...p} />}
    />
  );
}

/** One server row; memoised so ping updates only re-render the rows whose values changed. */
const ArkRow = memo(function ArkRow(props: RowProps) {
  const s = props.server;
  const r = s.ark;
  const wipe = parseWipe(s.name);
  const fresh = isFreshWipe(wipe);
  const newWorld = isNewWorld(r);
  const mode = modeShort(r);
  return (
    <ServerRow
      {...props}
      grid={GRID}
      nameMarks={r?.official && <OfficialMark title={t('Official server, run by the makers of ARK')} />}
      subline={
        <>
          {s.region ? ` · ${regionLabel(s.region)}` : ''}
          {/* Narrow list without the map column: it stays in this line. */}
          {s.map ? <span className="@lg:hidden"> · {s.map}</span> : null}
          {s.version ? ` · V ${s.version}` : ''}
          {r?.modCount ? ` · ${t('{n} mods', { n: r.modCount })}` : ''}
          {wipe && <span className={fresh ? 'text-good' : ''}> · {wipeLabel(wipe)}</span>}
          {/* Without the mode and day columns: they stay in this line (the day only when the world is new). */}
          {mode ? <span className="@3xl:hidden"> · {mode}</span> : null}
          {newWorld && r?.day != null ? <span className="text-good @3xl:hidden"> · {t('Day {n}', { n: r.day })}</span> : null}
        </>
      }
    >
      <span className={`truncate text-[13px] ${MEDIUM_UP}`} title={s.map || undefined}>
        {s.map || '–'}
      </span>
      <span className={`text-right font-mono text-[13px] text-muted ${WIDE_ONLY}`} title={modeHelp(r)}>
        {mode ?? '–'}
      </span>
      <span className={`text-right font-mono text-[13px] tabular-nums ${WIDE_ONLY} ${newWorld ? 'text-good' : 'text-muted'}`} title={t(DAY_HELP)}>
        {r?.day != null ? r.day.toLocaleString(locale()) : '–'}
      </span>
    </ServerRow>
  );
});

const PASTE_HINT = msg('Command copied. In ARK, on the main menu, press Tab to open the console, paste with Ctrl+V and press Enter.');

/** Details column of an ARK server: everything the list knows; Join starts ARK and copies the console command. */
function ArkPanel(props: PanelProps) {
  const { server } = props;
  const r = server.ark;
  const address = key(server);
  const [password, setPassword] = useState('');
  /** The console command went to the clipboard with the last Join: the steps to paste it stay in view. */
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setCopied(false);
    setPassword('');
  }, [address]);
  const command = arkJoinCommand(address, server.passwordProtected ? password : null);
  const streamer = useStreamerMode();

  async function join() {
    const copiedNow = await navigator.clipboard.writeText(command).then(
      () => true,
      () => false,
    );
    const result = await api.joinServer({ host: server.host, port: server.port, queryPort: server.queryPort, name: server.name, modIds: [] }, 'asa');
    if (!result.ok) return { ok: false, message: { tone: 'bad' as const, text: t(result.error) } };
    setCopied(copiedNow);
    return { ok: true, hint: copiedNow ? PASTE_HINT : undefined, message: copiedNow ? undefined : { tone: 'bad' as const, text: t('The command could not be copied. Copy it with the button next to it.') } };
  }

  const wipe = parseWipe(server.name);
  const unknown = t('unknown');
  const yesNo = (v: boolean | null | undefined) => (v == null ? unknown : v ? t('Yes') : t('No'));
  const facts: Fact[] = [
    [t('Map'), server.map || unknown],
    [t('Mode'), modeShort(r) ?? unknown, modeHelp(r)],
    [t('Server type'), r?.official == null ? unknown : r.official ? t('Official server') : t('Community server')],
    ...(r?.day != null ? [[t('Day'), <span className={isNewWorld(r) ? 'text-good' : undefined}>{r.day.toLocaleString(locale())}</span>, t(DAY_HELP)] as Fact] : []),
    [t('Mods'), r?.modCount ? t('{n} mods', { n: r.modCount }) : t('None'), r?.modCount ? t('ARK downloads them itself when you join (CurseForge)') : undefined],
    [t('Platforms'), r?.platforms.length ? r.platforms.map((p) => t(PLATFORM_LABELS[p])).join(', ') : unknown],
    [t('Cluster'), r ? yesNo(r.cluster) : unknown, t('Characters and dinos can travel between the servers of a cluster')],
    [t('BattlEye'), yesNo(r?.battleye)],
    ...(wipe ? [[t('Wipe'), wipeLabel(wipe), t('Going by the server name')] as Fact] : []),
    [t('Password'), server.passwordProtected ? t('Yes') : r?.password === false ? t('No') : unknown],
    [t('Version'), server.version || unknown],
  ];

  return (
    <DetailsPanel
      {...props}
      facts={facts}
      badges={
        <>
          {r?.official && <Badge tone="accent">{t('Official')}</Badge>}
          {r?.pve != null && <Badge tone={r.pve ? 'good' : 'warn'}>{modeShort(r)}</Badge>}
          {r && arkCrossplay(r.platforms) && <Badge title={t(CROSSPLAY_HELP)}>{t('Crossplay')}</Badge>}
          {r && (r.modCount > 0 ? <Badge>{t('Modded')}</Badge> : <Badge>{t('Vanilla')}</Badge>)}
          {isFresh(r, wipe) && <Badge tone="accent">{t('Fresh wipe')}</Badge>}
        </>
      }
      footer={
        <>
          {copied ? (
            <Notice tone="good">
              <ClipboardCheck className="mr-1 inline size-4 align-[-3px]" aria-hidden />
              {t(PASTE_HINT)}
            </Notice>
          ) : (
            <p className="text-xs text-muted">{t('ARK cannot be told to join a server from outside the game. Join starts ARK and copies a console command: paste it in the console (Tab) on the main menu.')}</p>
          )}
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-panel-2 px-2 py-1 font-mono text-[12px] text-muted" title={streamer.on ? undefined : command}>
              {streamer.on ? (
                <>
                  open <ServerAddress real={address} />
                </>
              ) : server.passwordProtected && password ? (
                arkJoinCommand(address, '•'.repeat(Math.min(password.length, 8)))
              ) : (
                command
              )}
            </code>
            <CopyCommand text={command} />
          </div>
          {server.passwordProtected && <Input type="password" placeholder={t('Server password')} value={password} onChange={(e) => setPassword(e.target.value)} />}
          {r && r.modCount > 0 && <p className="text-xs text-muted">{t("ARK downloads the server's mods itself when you join.")}</p>}
        </>
      }
      join={join}
    />
  );
}

/** Copies the console command; says so for a moment. */
function CopyCommand({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard.writeText(text).then(() => setDone(true))}
      title={t('Copy command')}
      aria-label={t('Copy command')}
      className={`${TOOL_BUTTON} bg-close text-close-text`}
    >
      {done ? <ClipboardCheck className="size-4 text-accent" aria-hidden /> : <Copy className="size-4" aria-hidden />}
    </button>
  );
}
