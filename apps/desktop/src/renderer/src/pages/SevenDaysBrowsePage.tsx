import { memo, useCallback, useMemo, useState } from 'react';
import { Moon, Package, Sun, Tag, TrendingUp, TriangleAlert } from 'lucide-react';
import { DEFAULT_SEVEN_DAYS_FILTER, isDefaultSevenDaysFilter, matchesSevenDaysFilter, type SevenDaysFilter, type SevenDaysServerInfo } from '@gamehub/games';
import type { BrowseServer, Settings } from '../../../shared/ipc';
import { locale, msg, t } from '../lib/i18n';
import { regionLabel } from '../lib/regions';
import { Badge, Notice } from '../components/ui';
import { PvpDropdown, pvpChoiceLabel } from '../components/PvpDropdown';
import { Dropdown } from '../components/Dropdown';
import type { ActiveFilter } from '../components/SearchBar';
import { ServerDescription } from '../components/ServerPanel';
import { discordInviteIn } from '../lib/links';
import { useStreamerMode } from '../lib/streamer-mode';
import { useSavedFilter } from '../lib/saved-filters';
import { useServerBrowser, type SortValue } from '../lib/useServerBrowser';
import {
  ColumnHeader,
  DetailsPanel,
  FilterPanel,
  GameBrowserPage,
  MEDIUM_UP,
  RegionDropdown,
  ServerRow,
  WIDE_ONLY,
  commonActiveFilters,
  countsOf,
  opts,
  pairLabel,
  regionCountsOf,
  steamJoin,
  type Fact,
  type PanelProps,
  type RowProps,
} from '../components/GameBrowser';

/**
 * 7 Days to Die server browser, built like the other games' (components/GameBrowser.tsx): the
 * filters are the game's own, read from the settings each server puts in the Steam list: PvE/PvP,
 * world age (in-game day), XP and loot multipliers, blood moon, game version; region by IP.
 * The game needs nothing from GameHub: Join hands the server to Steam.
 */

type SortKey = 'day' | 'mode' | 'xp' | 'loot';
const DEFAULT_DIR: Record<SortKey, 1 | -1> = { day: 1, mode: 1, xp: -1, loot: -1 };

/** Narrow: name, ping, players. Medium: + day. Wide: + PvE/PvP, XP and loot. */
const GRID =
  'server-columns grid grid-cols-[28px_minmax(0,1fr)_64px_80px_28px] items-center gap-2 @lg:grid-cols-[28px_minmax(0,1fr)_64px_64px_80px_28px] @3xl:grid-cols-[28px_minmax(0,4fr)_var(--played-col,)_64px_64px_64px_64px_72px_96px_32px] @3xl:gap-3';

const WORLD_AGE: Array<[string, string]> = [
  ['0', msg('Any world age')],
  ['7', msg('Day 7 or earlier')],
  ['30', msg('Day 30 or earlier')],
  ['100', msg('Day 100 or earlier')],
];
const XP_LEVELS: Array<[string, string]> = [
  ['0', msg('Any XP')],
  ['150', 'XP ≥ 150 %'],
  ['200', 'XP ≥ 200 %'],
  ['500', 'XP ≥ 500 %'],
];
const LOOT_LEVELS: Array<[string, string]> = [
  ['0', msg('Any loot')],
  ['150', msg('Loot ≥ 150 %')],
  ['200', msg('Loot ≥ 200 %')],
  ['500', msg('Loot ≥ 500 %')],
];
const BLOOD_MOONS: Array<[SevenDaysFilter['bloodMoon'], string]> = [
  ['any', msg('Any blood moon')],
  ['default', msg('Every 7 days (default)')],
  ['longer', msg('Less often or off')],
  ['shorter', msg('More often')],
];
/** Who may kill whom (PlayerKillingMode). */
const KILLING: string[] = [msg('No killing (PvE)'), msg('Kill allies only'), msg('Kill strangers only'), msg('Kill everyone')];
const DROP_ON_DEATH: string[] = [msg('Nothing'), msg('Everything'), msg('Toolbelt only'), msg('Backpack only'), msg('Everything is deleted')];
const FRESH_DAYS = 7;
const DAY_HELP = msg('In-game day the world is on. A fresh (wiped) world starts at day 1.');

/** "PvE" / "PvP" for the list, the exact rule as its tooltip. */
function modeShort(info: SevenDaysServerInfo | null | undefined): string | null {
  if (info?.killingMode == null) return null;
  return info.killingMode === 0 ? t('PvE') : t('PvP');
}
const killingName = (k: number | null | undefined) => (k == null ? null : t(KILLING[k] ?? String(k)));
const percent = (n: number | null | undefined) => (n == null ? null : `${n.toLocaleString(locale())} %`);

/** Next blood moon day (the server may shift it a little with its blood moon range). */
function nextBloodMoon(day: number | null | undefined, every: number | null | undefined): number | null {
  if (!day || !every) return null;
  return Math.ceil(day / every) * every;
}

function sortValue(s: BrowseServer, k: SortKey): SortValue {
  const r = s.sevenDays;
  if (k === 'day') return r?.day ?? null;
  if (k === 'mode') return r?.killingMode ?? null;
  if (k === 'xp') return r?.xp ?? null;
  return r?.loot ?? null;
}

export function SevenDaysBrowsePage({ settings, onSettings, active = true }: { settings: Settings; onSettings: (s: Settings) => void; /** On screen (this game chosen, Browse open). */ active?: boolean }) {
  const [filter, setFilter] = useSavedFilter<SevenDaysFilter>('7dtd', 'filter', DEFAULT_SEVEN_DAYS_FILTER);
  const set = <K extends keyof SevenDaysFilter>(k: K) => (v: SevenDaysFilter[K]) => setFilter((f) => ({ ...f, [k]: v }));
  const matches = useCallback((s: BrowseServer) => matchesSevenDaysFilter({ info: s.sevenDays, region: s.region, version: s.version }, filter), [filter]);
  const b = useServerBrowser<SortKey>({
    game: '7dtd',
    settings,
    onSettings,
    active,
    favorites: settings.sevenDaysFavorites,
    recent: settings.sevenDaysRecent,
    matches,
    sortValue,
    defaultDir: DEFAULT_DIR,
    directConnect: true,
  });
  const filtersActive = !isDefaultSevenDaysFilter(filter) || b.commonActive;
  const resetFilters = () => {
    setFilter(DEFAULT_SEVEN_DAYS_FILTER);
    b.resetCommon();
  };

  const servers = b.list?.servers;
  const regionCounts = useMemo(() => regionCountsOf(servers), [servers]);
  /** Game versions the servers run, most servers first ("3.5"). */
  const versionCounts = useMemo(() => countsOf(servers, (s) => s.version), [servers]);

  const activeFilters: ActiveFilter[] = [
    filter.mode !== 'any' && { key: 'mode', label: pvpChoiceLabel(filter.mode), clear: () => set('mode')('any') },
    filter.maxDay !== 0 && { key: 'day', label: pairLabel(WORLD_AGE, String(filter.maxDay)), clear: () => set('maxDay')(0) },
    filter.minXp !== 0 && { key: 'xp', label: pairLabel(XP_LEVELS, String(filter.minXp)), clear: () => set('minXp')(0) },
    filter.minLoot !== 0 && { key: 'loot', label: pairLabel(LOOT_LEVELS, String(filter.minLoot)), clear: () => set('minLoot')(0) },
    filter.bloodMoon !== 'any' && { key: 'moon', label: t('Blood moon: {when}', { when: pairLabel(BLOOD_MOONS, filter.bloodMoon) }), clear: () => set('bloodMoon')('any') },
    filter.version !== 'any' && { key: 'version', label: t('Version {v}', { v: filter.version }), clear: () => set('version')('any') },
    filter.region !== 'any' && { key: 'region', label: regionLabel(filter.region), clear: () => set('region')('any') },
    ...commonActiveFilters(b),
  ].filter((f): f is ActiveFilter => !!f);

  const filters = (
    <FilterPanel
      b={b}
      active={filtersActive}
      onReset={resetFilters}
      dropdowns={
        <>
          <PvpDropdown value={filter.mode} onChange={set('mode')} />
          <Dropdown label={t('World age')} icon={Sun} className="min-w-44 max-w-72" value={String(filter.maxDay)} onChange={(v) => set('maxDay')(Number(v))} options={opts(WORLD_AGE)} />
          <Dropdown label={t('XP')} icon={TrendingUp} className="min-w-40 max-w-72" value={String(filter.minXp)} onChange={(v) => set('minXp')(Number(v))} options={opts(XP_LEVELS)} />
          <Dropdown label={t('Loot')} icon={Package} className="min-w-40 max-w-72" value={String(filter.minLoot)} onChange={(v) => set('minLoot')(Number(v))} options={opts(LOOT_LEVELS)} />
          <Dropdown label={t('Blood moon')} icon={Moon} className="min-w-44 max-w-72" value={filter.bloodMoon} onChange={set('bloodMoon')} options={opts(BLOOD_MOONS)} />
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
    />
  );

  return (
    <GameBrowserPage
      b={b}
      gameName="7 Days to Die"
      activeFilters={activeFilters}
      filtersActive={filtersActive}
      onReset={resetFilters}
      filters={filters}
      grid={GRID}
      columns={
        <>
          <ColumnHeader from="medium" label={t('Day')} title={t(DAY_HELP)} k="day" sort={b.sort} onSort={b.toggleSort} />
          <ColumnHeader from="wide" label={t('Mode')} title={t('PvE: players cannot kill each other. PvP: they can.')} k="mode" sort={b.sort} onSort={b.toggleSort} />
          <ColumnHeader from="wide" label="XP" title={t('XP multiplier (100 % = default)')} k="xp" sort={b.sort} onSort={b.toggleSort} />
          <ColumnHeader from="wide" label={t('Loot')} title={t('Loot abundance (100 % = default)')} k="loot" sort={b.sort} onSort={b.toggleSort} />
        </>
      }
      unlistedCells={[`text-right ${MEDIUM_UP}`, `text-right ${WIDE_ONLY}`, `text-right ${WIDE_ONLY}`, `text-right ${WIDE_ONLY}`]}
      renderRow={(p) => <SevenDaysRow key={p.server.address} {...p} />}
      renderPanel={(p) => <SevenDaysPanel {...p} />}
    />
  );
}

/** One server row; memoised so ping updates only re-render the rows whose values changed. */
const SevenDaysRow = memo(function SevenDaysRow(props: RowProps) {
  const streamer = useStreamerMode();
  const r = props.server.sevenDays;
  const s = props.server;
  const fresh = r?.day != null && r.day <= FRESH_DAYS;
  return (
    <ServerRow
      {...props}
      grid={GRID}
      subline={
        <>
          {s.region ? ` · ${regionLabel(s.region)}` : ''}
          {s.map && streamer.map(s.map) ? ` · ${s.map}` : ''}
          {s.version ? ` · V ${s.version}` : ''}
          {/* Narrow list without the day column: the day stays in this line. */}
          {r?.day != null ? <span className="@lg:hidden"> · {t('Day {n}', { n: r.day })}</span> : null}
        </>
      }
    >
      <span className={`text-right font-mono text-[13px] tabular-nums ${MEDIUM_UP} ${fresh ? 'text-good' : 'text-muted'}`} title={fresh ? t('Fresh world') : undefined}>
        {r?.day ?? '–'}
      </span>
      <span className={`text-right font-mono text-[13px] text-muted ${WIDE_ONLY}`} title={killingName(r?.killingMode) ?? undefined}>
        {modeShort(r) ?? '–'}
      </span>
      <span className={`text-right font-mono text-[13px] tabular-nums ${WIDE_ONLY}`}>{percent(r?.xp) ?? '–'}</span>
      <span className={`text-right font-mono text-[13px] tabular-nums ${WIDE_ONLY}`}>{percent(r?.loot) ?? '–'}</span>
    </ServerRow>
  );
});

/** Details column of a 7 Days to Die server: the world's settings instead of a mod list. */
function SevenDaysPanel(props: PanelProps) {
  const { server } = props;
  const streamer = useStreamerMode();
  const r = server.sevenDays;
  const fromText = discordInviteIn(r?.description, r?.website);
  const next = nextBloodMoon(r?.day, r?.bloodMoonEvery);
  const unknown = t('unknown');
  const facts: Fact[] = [
    [t('Day'), r?.day != null ? `${t('Day {n}', { n: r.day })}${r.hour != null ? `, ${String(r.hour).padStart(2, '0')}:00` : ''}` : unknown, t(DAY_HELP)],
    [t('Mode'), killingName(r?.killingMode) ?? unknown],
    [
      t('Blood moon'),
      r?.bloodMoonEvery == null ? unknown : r.bloodMoonEvery === 0 ? t('Off') : `${t('Every {n} days', { n: r.bloodMoonEvery })}${next ? ` · ${t('next: day {n}', { n: next })}` : ''}`,
      t('Horde night. The server may move it by a day or two.'),
    ],
    ['XP', percent(r?.xp) ?? unknown, t('XP multiplier (100 % = default)')],
    [t('Loot'), percent(r?.loot) ?? unknown, t('Loot abundance (100 % = default)')],
    [t('Day length'), r?.dayLength ? t('{n} min', { n: r.dayLength }) : unknown, t('Real minutes per in-game day')],
    [t('Drop on death'), r?.dropOnDeath != null ? t(DROP_ON_DEATH[r.dropOnDeath] ?? String(r.dropOnDeath)) : unknown],
    [t('Land claims'), r?.landClaims ?? unknown, t('Land claim blocks per player')],
    [t('Max zombies'), r?.maxZombies ?? unknown],
    ...(server.map && !streamer.map(server.map) ? [] : ([[t('Map'), server.map ? `${server.map}${r?.worldSize ? ` (${Math.round(r.worldSize / 1024)}k)` : ''}` : unknown]] as Fact[])),
    [t('Language'), r?.language || unknown],
    [t('Version'), server.version || unknown],
    ['EAC', r?.eac == null ? unknown : r.eac ? t('On') : t('Off'), t('Easy Anti-Cheat. With EAC on, the game must start with EAC too.')],
  ];

  return (
    <DetailsPanel
      {...props}
      facts={facts}
      // The server's Discord, right of Join, as for DayZ; else the first invite in its description or website.
      discord={server.discord ?? (fromText ? { code: fromText, name: null } : null)}
      badges={
        <>
          {r?.killingMode != null && <Badge tone={r.killingMode === 0 ? 'good' : 'warn'}>{modeShort(r)}</Badge>}
          {r?.day != null && r.day <= FRESH_DAYS && <Badge tone="accent">{t('Fresh world')}</Badge>}
        </>
      }
      footer={
        <>
          <p className="text-xs text-muted">{t('7 Days to Die needs nothing from GameHub. GameHub hands the address to Steam, which starts the game and connects.')}</p>
          {r?.requiresMod && (
            <Notice tone="warn">
              <TriangleAlert className="mr-1 inline size-4 align-[-3px]" aria-hidden />
              {t("This server needs mods on your PC. GameHub cannot install them for 7 Days to Die: see the server's website or Discord.")}
            </Notice>
          )}
        </>
      }
      join={() => steamJoin(server, '7dtd', msg('Steam is starting 7 Days to Die and connecting to the server.'))}
    >
      <ServerDescription text={r?.description} website={r?.website} />
    </DetailsPanel>
  );
}
