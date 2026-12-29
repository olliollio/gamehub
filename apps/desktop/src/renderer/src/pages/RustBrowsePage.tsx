import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, Hammer, MapPin, Pickaxe, Repeat, UsersRound } from 'lucide-react';
import {
  DEFAULT_RUST_FILTER,
  FORCE_WIPE_NOW_MS,
  blueprintWipeInName,
  estimateNextWipe,
  isDefaultRustFilter,
  matchesRustFilter,
  nextForceWipe,
  type RateFilter,
  type RustFilter,
  type RustMode,
  type TeamFilter,
} from '@gamehub/games';
import type { BrowseServer, ServerDetails, Settings } from '../../../shared/ipc';
import { locale, msg, t } from '../lib/i18n';
import { useStreamerMode } from '../lib/streamer-mode';
import { REGIONS, countryLabel, regionLabel } from '../lib/regions';
import { Badge, Chip } from '../components/ui';
import { PvpDropdown, pvpChoiceLabel } from '../components/PvpDropdown';
import { Dropdown, type DropdownOption } from '../components/Dropdown';
import { GroupPicker } from '../components/GroupPicker';
import type { ActiveFilter } from '../components/SearchBar';
import { ServerDescription } from '../components/ServerPanel';
import { discordInviteIn } from '../lib/links';
import { RustMapPicture } from '../components/RustMap';
import { useSavedFilter } from '../lib/saved-filters';
import { useServerBrowser, type SortValue } from '../lib/useServerBrowser';
import {
  ColumnHeader,
  DetailsPanel,
  FilterPanel,
  GameBrowserPage,
  IpDataCredit,
  MEDIUM_UP,
  ServerRow,
  WIDE_ONLY,
  commonActiveFilters,
  opts,
  pairLabel,
  regionCountsOf,
  steamJoin,
  type Fact,
  type PanelProps,
  type RowProps,
} from '../components/GameBrowser';

/**
 * Rust server browser, built like the other games' (components/GameBrowser.tsx). The filters are
 * Rust's own, read from the servers' Steam tags: mode and server type, wipe, wipe cycle, team size,
 * gather rate; region and country by IP address (else the region tag). Rust needs no mods from GameHub: Join hands the
 * server to Steam.
 */

type SortKey = 'wipe' | 'team' | 'rate';
const DEFAULT_DIR: Record<SortKey, 1 | -1> = { wipe: -1, team: 1, rate: 1 };

/** Narrow: name, ping, players. Medium: + last wipe. Wide: + team size and gather rate. */
const GRID =
  'server-columns grid grid-cols-[28px_minmax(0,1fr)_64px_80px_28px] items-center gap-2 @lg:grid-cols-[28px_minmax(0,1fr)_72px_64px_80px_28px] @3xl:grid-cols-[28px_minmax(0,4fr)_var(--played-col,)_80px_88px_112px_72px_96px_32px] @3xl:gap-3';

/** Rust's own player steps: its servers are bigger than other games'. */
const MIN_PLAYERS: Array<[string, string]> = [
  ['0', msg('Any players')],
  ['1', msg('1+ players')],
  ['10', msg('10+ players')],
  ['50', msg('50+ players')],
  ['200', msg('200+ players')],
];

/** How the game plays, then what the server is for: one dropdown with two headings, named as in Rust's own server browser. */
const GAME_MODES: Array<[RustMode, string]> = [
  ['vanilla', msg('Vanilla')],
  ['modded', msg('Modded')],
  ['softcore', msg('Softcore')],
  ['hardcore', msg('Hardcore')],
  ['primitive', msg('Primitive')],
  ['premium', msg('Premium')],
  ['secure', msg('Secure')],
];
const SERVER_TYPES: Array<[RustMode, string]> = [
  ['minigame', msg('Minigame')],
  ['roleplay', msg('Roleplay')],
  ['builds', msg('Build server')],
  ['training', msg('Combat training')],
  ['creative', msg('Creative')],
  ['battlefield', msg('Battlefield')],
  ['broyale', msg('Battle Royale')],
];
const MODES = [...GAME_MODES, ...SERVER_TYPES];

function modeOptions(servers: BrowseServer[] | undefined): Array<DropdownOption<RustMode | 'any'>> {
  const counts = new Map<RustMode, number>();
  for (const s of servers ?? []) for (const m of s.rust?.modes ?? []) counts.set(m, (counts.get(m) ?? 0) + 1);
  const group = (heading: string, modes: Array<[RustMode, string]>) =>
    modes.map(([value, label], i) => ({ value, label: t(label), meta: (counts.get(value) ?? 0).toLocaleString(locale()), heading: i === 0 ? heading : undefined }));
  return [{ value: 'any', label: t('Any mode') }, ...group(t('Game mode'), GAME_MODES), ...group(t('Server type'), SERVER_TYPES)];
}
/** Last wipe (days ago) and, with "n", the next wipe (estimated, within days): one dropdown. */
const WIPED: Array<[string, string]> = [
  ['0', msg('Any wipe')],
  ['1', msg('Wiped ≤ 1 day')],
  ['3', msg('Wiped ≤ 3 days')],
  ['7', msg('Wiped ≤ 7 days')],
  ['n1', msg('Wipes within 24 h')],
  ['n3', msg('Wipes within 3 days')],
];
const wipeValue = (f: RustFilter) => (f.wipesWithinDays ? `n${f.wipesWithinDays}` : String(f.wipedWithinDays));
const NEXT_WIPE_HELP = msg('Estimated from the past wipes of this server, so it can be off. Every server wipes at the latest with the monthly force wipe.');
const SECURE_HELP = msg('Secure server: Rust only lets you in if TPM 2.0 and Secure Boot are turned on in your PC.');
const FORCE_WIPE_HELP = msg('Force wipe: once a month the Rust update wipes the maps of all servers, on the first Thursday at 19:00 London time.');
const CYCLES: Array<[RustFilter['wipeCycle'], string]> = [
  ['any', msg('Any cycle')],
  ['weekly', msg('Weekly')],
  ['biweekly', msg('Biweekly')],
  ['monthly', msg('Monthly')],
];
const TEAMS: Array<[TeamFilter, string]> = [
  ['any', msg('Any team size')],
  ['solo', msg('Solo')],
  ['duo', msg('Duo')],
  ['trio', msg('Trio')],
  ['quad', msg('Quad')],
  ['nolimit', msg('No limit')],
];
const RATES: Array<[RateFilter, string]> = [
  ['any', msg('Any gather rate')],
  ['1x', msg('1x (vanilla)')],
  ['2x', '2x'],
  ['3x', '3x'],
  ['5x', '4x–5x'],
  ['10x', msg('6x and more')],
];
/** Rust's own region tags. */
const REGION_NAMES: Record<string, string> = {
  EU: msg('Europe'),
  NA: msg('North America'),
  SA: msg('South America'),
  EA: msg('East Asia'),
  WA: msg('West Asia'),
  OC: msg('Oceania'),
  AF: msg('Africa'),
};
const regionName = (r: string) => t(REGION_NAMES[r] ?? r);
const modeName = (m: string) => (m === 'pve' ? t('PvE') : t(MODES.find(([k]) => k === m)?.[1] ?? m));
const cycleName = (c: string) => t(CYCLES.find(([k]) => k === c)?.[1] ?? c);
const GATHER_RATE_HELP = msg('Gather rate: how many resources you get per hit compared to vanilla (2x = twice as much). Read from the server name; vanilla servers count as 1x.');

/** "6 h" since the last wipe (the column says "Wiped"); null when unknown. */
function wipeAge(lastWipe: number | null | undefined, now = Date.now()): string | null {
  if (!lastWipe) return null;
  const minutes = Math.max(0, Math.round((now - lastWipe) / 60_000));
  if (minutes < 60) return t('{n} min', { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 48) return t('{n} h', { n: hours });
  return t('{n} d', { n: Math.round(hours / 24) });
}

function teamName(limit: number | null | undefined): string | null {
  if (limit === null || limit === undefined) return null;
  const names = [msg('No limit'), msg('Solo'), msg('Duo'), msg('Trio'), msg('Quad')];
  return limit < names.length ? t(names[limit]!) : t('Max {n}', { n: limit });
}


function sortValue(s: BrowseServer, k: SortKey): SortValue {
  const r = s.rust;
  if (k === 'wipe') return r?.lastWipe ?? null;
  // No limit sorts after every limit.
  if (k === 'team') return r?.teamLimit == null ? null : r.teamLimit === 0 ? 100_000 : r.teamLimit;
  return r?.gatherRate ?? null;
}

/** After a row refresh: the list's tags, but the map, description and website the details asked for stay. */
function mergeRefreshed(cur: ServerDetails, row: BrowseServer): ServerDetails {
  if (!row.rust) return cur;
  return { ...cur, rust: cur.rust ? { ...row.rust, world: cur.rust.world, description: cur.rust.description, website: cur.rust.website } : row.rust };
}

export function RustBrowsePage({ settings, onSettings, active = true }: { settings: Settings; onSettings: (s: Settings) => void; /** On screen (this game chosen, Browse open). */ active?: boolean }) {
  const [filter, setFilter] = useSavedFilter<RustFilter>('rust', 'filter', DEFAULT_RUST_FILTER);
  const [noQueue, setNoQueue] = useSavedFilter('rust', 'noQueue', false);
  const set = <K extends keyof RustFilter>(k: K) => (v: RustFilter[K]) => setFilter((f) => ({ ...f, [k]: v }));
  /** ISO code; region and country share one dropdown, so at most one of them is set. */
  const [country, setCountry] = useSavedFilter('rust', 'country', 'any');
  const [geo, setGeo] = useState(false);
  const [hasCountries, setHasCountries] = useState(false);
  const matches = useCallback(
    (s: BrowseServer) => {
      if (noQueue && (s.queue ?? 0) > 0) return false;
      // Region by IP address, as in the other games, once the list carries it; until then the region tag the server owner set in Steam.
      if (geo && filter.region !== 'any' && s.region !== filter.region) return false;
      if (hasCountries && country !== 'any' && s.country !== country) return false;
      return matchesRustFilter(s.rust, geo ? { ...filter, region: 'any' } : filter, Date.now());
    },
    [filter, geo, noQueue, country, hasCountries],
  );
  // Without `geo`: it changes when the list comes in, not by the player's choice.
  const chosen = useMemo(() => ({ filter, noQueue, country }), [filter, noQueue, country]);
  const b = useServerBrowser<SortKey>({
    game: 'rust',
    settings,
    onSettings,
    active,
    favorites: settings.rustFavorites,
    recent: settings.rustRecent,
    matches,
    chosen,
    sortValue,
    defaultDir: DEFAULT_DIR,
    mergeRefreshed,
    directConnect: true,
  });
  const servers = b.list?.servers;
  useEffect(() => {
    setGeo((servers ?? []).some((s) => s.region));
    setHasCountries((servers ?? []).some((s) => s.country));
  }, [servers]);
  const filtersActive = !isDefaultRustFilter(filter) || country !== 'any' || noQueue || b.commonActive;
  const resetFilters = () => {
    setFilter(DEFAULT_RUST_FILTER);
    setCountry('any');
    setNoQueue(false);
    b.resetCommon();
  };

  const modes = useMemo(() => modeOptions(servers), [servers]);
  const places = useMemo(() => {
    const byCount = (counts: Map<string, number>, label: (id: string) => string) => [...counts].sort((a, b) => b[1] - a[1]).map(([id, count]) => ({ id, label: label(id), count }));
    const regions = regionCountsOf(servers, (s) => (geo ? s.region : s.rust?.region));
    return [
      {
        label: t('Region'),
        items: geo ? REGIONS.filter((r) => regions.has(r.id)).map((r) => ({ id: r.id as string, label: t(r.label), count: regions.get(r.id) ?? 0 })) : byCount(regions, regionName),
      },
      { label: t('Country'), items: byCount(regionCountsOf(servers, (s) => s.country), countryLabel) },
    ].filter((g) => g.items.length > 0);
  }, [servers, geo]);
  /** Country codes are two capitals; region ids are lower-case, but Rust's own region tags are not ("EU"). */
  const pickPlace = (v: string) => {
    const isCountry = hasCountries && /^[A-Z]{2}$/.test(v);
    setCountry(isCountry ? v : 'any');
    set('region')(isCountry ? 'any' : v);
  };

  const activeFilters: ActiveFilter[] = [
    filter.mode !== 'any' && { key: 'mode', label: modeName(filter.mode), clear: () => set('mode')('any') },
    filter.pvp !== 'any' && { key: 'pvp', label: pvpChoiceLabel(filter.pvp), clear: () => set('pvp')('any') },
    (filter.wipedWithinDays !== 0 || filter.wipesWithinDays !== 0) && {
      key: 'wiped',
      label: pairLabel(WIPED, wipeValue(filter)),
      clear: () => setFilter((f) => ({ ...f, wipedWithinDays: 0, wipesWithinDays: 0 })),
    },
    filter.wipeCycle !== 'any' && { key: 'cycle', label: cycleName(filter.wipeCycle), clear: () => set('wipeCycle')('any') },
    filter.team !== 'any' && { key: 'team', label: pairLabel(TEAMS, filter.team), clear: () => set('team')('any') },
    filter.rate !== 'any' && { key: 'rate', label: t('Gather rate {rate}', { rate: pairLabel(RATES, filter.rate) }), clear: () => set('rate')('any') },
    filter.region !== 'any' && { key: 'region', label: geo ? regionLabel(filter.region) : regionName(filter.region), clear: () => set('region')('any') },
    country !== 'any' && { key: 'country', label: countryLabel(country), clear: () => setCountry('any') },
    ...commonActiveFilters(b, MIN_PLAYERS),
    noQueue && { key: 'queue', label: t('No queue'), clear: () => setNoQueue(false) },
  ].filter((f): f is ActiveFilter => !!f);

  const filters = (
    <FilterPanel
      b={b}
      active={filtersActive}
      onReset={resetFilters}
      players={MIN_PLAYERS}
      // Rust's list does not say which servers need a password.
      password={false}
      dropdowns={
        <>
          <PvpDropdown value={filter.pvp} onChange={set('pvp')} />
          <Dropdown label={t('Mode')} icon={Hammer} className="min-w-40 max-w-72" value={filter.mode} onChange={set('mode')} options={modes} />
          <Dropdown
            label={t('Wipe')}
            icon={CalendarClock}
            className="min-w-44 max-w-72"
            value={wipeValue(filter)}
            onChange={(v) =>
              setFilter((f) => (v.startsWith('n') ? { ...f, wipedWithinDays: 0, wipesWithinDays: Number(v.slice(1)) } : { ...f, wipedWithinDays: Number(v), wipesWithinDays: 0 }))
            }
            options={opts(WIPED)}
          />
          <Dropdown label={t('Wipe cycle')} icon={Repeat} className="min-w-40 max-w-72" value={filter.wipeCycle} onChange={set('wipeCycle')} options={opts(CYCLES)} />
          <Dropdown label={t('Team size')} icon={UsersRound} className="min-w-44 max-w-72" value={filter.team} onChange={set('team')} options={opts(TEAMS)} />
          <Dropdown label={t('Gather rate')} icon={Pickaxe} className="min-w-44 max-w-72" value={filter.rate} onChange={set('rate')} options={opts(RATES)} />
          <GroupPicker
            value={country !== 'any' ? country : filter.region}
            onChange={pickPlace}
            groups={places}
            none="any"
            noneLabel={t('Any region')}
            icon={MapPin}
            title={t('Region')}
            searchText={t('Search region or country')}
            emptyText={t('Nothing found')}
            valueLabel={country !== 'any' ? countryLabel(country) : regionLabel(filter.region)}
            footer={geo && <IpDataCredit source={b.list?.source} />}
          />
        </>
      }
      chips={<Chip label={t('No queue')} title={t('Hide servers with players waiting in a queue')} checked={noQueue} onChange={setNoQueue} />}
    />
  );

  return (
    <GameBrowserPage
      b={b}
      gameName="Rust"
      activeFilters={activeFilters}
      filtersActive={filtersActive}
      onReset={resetFilters}
      filters={filters}
      grid={GRID}
      listInfo={<ForceWipe />}
      columns={
        <>
          <ColumnHeader from="medium" label={t('Wiped')} title={t('Time since the last map wipe')} k="wipe" sort={b.sort} onSort={b.toggleSort} />
          <ColumnHeader from="wide" label={t('Team')} title={t('Largest team the server allows')} k="team" sort={b.sort} onSort={b.toggleSort} />
          <ColumnHeader from="wide" label={t('Gather rate')} title={t(GATHER_RATE_HELP)} k="rate" sort={b.sort} onSort={b.toggleSort} />
        </>
      }
      unlistedCells={[`text-right ${MEDIUM_UP}`, `text-right ${WIDE_ONLY}`, `text-right ${WIDE_ONLY}`]}
      renderRow={(p) => <RustRow key={p.server.address} {...p} />}
      renderPanel={(p) => <RustPanel {...p} />}
    />
  );
}

/** One server row; memoised so ping updates only re-render the rows whose values changed. */
const RustRow = memo(function RustRow(props: RowProps) {
  const s = props.server;
  const r = s.rust;
  const fresh = !!r?.lastWipe && Date.now() - r.lastWipe < 86_400_000;
  return (
    <ServerRow
      {...props}
      grid={GRID}
      subline={
        <>
          {s.region ? ` · ${regionLabel(s.region)}` : r?.region ? ` · ${regionName(r.region)}` : ''}
          {r?.wipeCycle ? ` · ${cycleName(r.wipeCycle)}` : ''}
          {r?.modes.length ? ` · ${r.modes.map(modeName).join(', ')}` : ''}
          {/* Narrow list without the wipe column: the last wipe stays in this line. */}
          {r?.lastWipe ? <span className="@lg:hidden"> · {t('Wiped {age} ago', { age: wipeAge(r.lastWipe) ?? '' })}</span> : null}
        </>
      }
    >
      <span
        className={`text-right font-mono text-[13px] ${MEDIUM_UP} ${fresh ? 'text-good' : 'text-muted'}`}
        title={r?.lastWipe ? `${t('Last wipe')}: ${new Date(r.lastWipe).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })}\n${t('Next wipe')}: ${nextWipeText(r)}` : undefined}
      >
        {wipeAge(r?.lastWipe) ?? '–'}
      </span>
      <span className={`text-right font-mono text-[13px] ${WIDE_ONLY}`}>{teamName(r?.teamLimit) ?? '–'}</span>
      <span className={`text-right font-mono text-[13px] ${WIDE_ONLY}`}>{r?.gatherRate ? `${r.gatherRate}x` : '–'}</span>
    </ServerRow>
  );
});

/** Details column of a Rust server: Rust's facts instead of a mod list. */
function RustPanel(props: PanelProps) {
  const { server, region } = props;
  const streamer = useStreamerMode();
  const r = server.rust;
  const blueprints = blueprintWipeInName(server.name);
  const fromText = discordInviteIn(r?.website, r?.description);
  const facts: Fact[] = [
    [
      t('Last wipe'),
      r?.lastWipe ? `${new Date(r.lastWipe).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })} (${t('{age} ago', { age: wipeAge(r.lastWipe) ?? '' })})` : t('unknown'),
    ],
    [t('Next wipe'), nextWipeText(r), t(NEXT_WIPE_HELP)],
    [t('Wipe cycle'), r?.wipeCycle ? cycleName(r.wipeCycle) : t('unknown')],
    ...(blueprints === null
      ? []
      : ([[t('Blueprints'), blueprints ? t('Wiped too (says the server name)') : t('Kept (says the server name)'), t('Whether the last wipe also took the blueprints you learned. Only the server name says this.')]] as Fact[])),
    [t('Team size'), teamName(r?.teamLimit) ?? t('unknown')],
    [t('Gather rate'), r?.gatherRate ? `${r.gatherRate}x` : t('unknown'), t(GATHER_RATE_HELP)],
    ...(server.map && !streamer.map(server.map) ? [] : ([[t('Map'), server.map || t('unknown')]] as Fact[])),
    ...(r?.world?.size ? ([[t('Map size'), `${r.world.size.toLocaleString(locale())} m`]] as Fact[]) : []),
    // Size and seed make the map: with them viewers could look the server up.
    ...(r?.world?.seed && !r.world.custom && !streamer.on ? ([[t('Seed'), String(r.world.seed)]] as Fact[]) : []),
    [t('Version'), server.version || t('unknown')],
  ];

  return (
    <DetailsPanel
      {...props}
      facts={facts}
      discord={server.discord ?? (fromText ? { code: fromText, name: null } : null)}
      badges={
        <>
          {!region && r?.region && <Badge>{regionName(r.region)}</Badge>}
          {r?.modes.map((m) => (
            <Badge key={m} tone={m === 'modded' ? 'accent' : m === 'vanilla' ? 'good' : m === 'secure' ? 'warn' : 'muted'} title={m === 'secure' ? t(SECURE_HELP) : undefined}>
              {modeName(m)}
            </Badge>
          ))}
        </>
      }
      top={<RustMapPicture world={r?.world} />}
      footer={
        <>
          {r?.modes.includes('secure') && <p className="text-xs text-warn">{t(SECURE_HELP)}</p>}
          <p className="text-xs text-muted">{t('Rust downloads what the server needs by itself. GameHub hands the address to Steam, which starts Rust and connects.')}</p>
        </>
      }
      join={() => steamJoin(server, 'rust', msg('Steam is starting Rust and connecting to the server.'))}
    >
      <ServerDescription text={r?.description} website={r?.website} />
    </DetailsPanel>
  );
}

/** "3 d", "5 h", "40 min" until a moment. */
function untilText(at: number, now = Date.now()): string {
  const minutes = Math.max(1, Math.round((at - now) / 60_000));
  if (minutes < 60) return t('{n} min', { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 48) return t('{n} h', { n: hours });
  return t('{n} d', { n: Math.round(hours / 24) });
}

const wipeDate = (at: number) => new Date(at).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The next wipe of a server: the estimate from its past wipes, else the force wipe as the latest date (see rust-wipe.ts in packages/games). */
function nextWipeText(r: ServerDetails['rust']): string {
  const next = estimateNextWipe(r);
  if (next.kind === 'estimate') return t('about {date} · in {time}', { date: wipeDate(next.at), time: untilText(next.at) });
  return t('by {date} (force wipe)', { date: wipeDate(next.at) });
}

/** "Force wipe in 17 d" above the list; amber on the last day, "now" for two hours after it started. */
function ForceWipe() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const at = nextForceWipe(now);
  const running = at <= now && now - at < FORCE_WIPE_NOW_MS;
  const soon = running || at - now < 86_400_000;
  return (
    <span className={`max-xl:hidden ${soon ? 'text-warn' : ''}`} title={`${t(FORCE_WIPE_HELP)}\n${new Date(at).toLocaleString(locale(), { dateStyle: 'full', timeStyle: 'short' })}`}>
      <CalendarClock className="mr-1 inline size-3 align-[-1px]" aria-hidden />
      {running ? t('Force wipe now') : t('Force wipe in {time}', { time: untilText(at, now) })}
      {' · '}
    </span>
  );
}

