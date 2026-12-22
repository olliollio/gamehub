import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Tag, TriangleAlert } from 'lucide-react';
import { DEFAULT_PZ_FILTER, isDefaultPzFilter, matchesPzFilter, type PzFilter, type PzServerInfo } from '@gamehub/games';
import type { BrowseServer, Settings } from '../../../shared/ipc';
import { locale, msg, t } from '../lib/i18n';
import { regionLabel } from '../lib/regions';
import { Badge, Chip, Input, Notice } from '../components/ui';
import { PvpDropdown, pvpChoiceLabel } from '../components/PvpDropdown';
import { Dropdown } from '../components/Dropdown';
import type { ActiveFilter } from '../components/SearchBar';
import { PuzzleUpright } from '../components/icons';
import { isWhitelistByName } from '../lib/access';
import { ServerDescription } from '../components/ServerPanel';
import { discordInviteIn } from '../lib/links';
import { daysSince, isFreshWipe, listedWipe, wipeLabel, type WipeInfo } from '../lib/wipe';
import { key, useServerBrowser, type SortValue } from '../lib/useServerBrowser';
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
 * Project Zomboid server browser, built like the other games' (components/GameBrowser.tsx).
 * The list (LauncherDB, else the GameHub service) carries PvE/PvP, vanilla/modded, whitelist and
 * the build; the details ask the server itself (A2S) for its description and mod names. The game
 * downloads a server's mods itself: Join hands the server (and a password) to Steam.
 */

type SortKey = 'mode' | 'mods' | 'wipe';
const DEFAULT_DIR: Record<SortKey, 1 | -1> = { mode: 1, mods: 1, wipe: 1 };

/** Narrow: name, ping, players. Medium: + PvE/PvP. Wide: + mods and last wipe. */
const GRID =
  'grid grid-cols-[28px_minmax(0,1fr)_64px_80px_28px] items-center gap-2 @lg:grid-cols-[28px_minmax(0,1fr)_64px_64px_80px_28px] @3xl:grid-cols-[28px_minmax(0,4fr)_var(--played-col,)_64px_72px_88px_72px_96px_32px] @3xl:gap-3';

const MOD_KINDS: Array<[PzFilter['mods'], string]> = [
  // Same words and order as DayZ's mods dropdown (Olli, 2026-12-22).
  ['any', msg('Modded + vanilla')],
  ['modded', msg('Modded')],
  ['vanilla', msg('Vanilla')],
];
const modeShort = (info: PzServerInfo | null | undefined): string | null => (info?.pvp == null ? null : info.pvp ? t('PvP') : t('PvE'));

/** "12 mods", "Vanilla" or null when not known. */
function modsShort(info: PzServerInfo | null | undefined): string | null {
  if (info?.modCount != null) return info.modCount === 0 ? t('Vanilla') : t('{n} mods', { n: info.modCount });
  if (info?.modded == null) return null;
  return info.modded ? t('Modded') : t('Vanilla');
}

/** Short form for the list column: "today", "3 d", "5 mo". */
function wipeShort(w: WipeInfo | null): string | null {
  if (!w || w.kind !== 'date') return null;
  const days = daysSince(w.at);
  if (days === 0) return t('today');
  return days < 60 ? t('{n} d', { n: days }) : t('{n} mo', { n: Math.round(days / 30) });
}

/** Last wipe from the list (LauncherDB reads it from the server's rules). */
const wipeOf = (s: BrowseServer) => listedWipe(s.pz?.wipeDate);

function sortValue(s: BrowseServer, k: SortKey): SortValue {
  const r = s.pz;
  if (k === 'mode') return r?.pvp == null ? null : r.pvp ? 1 : 0;
  if (k === 'mods') return r?.modCount ?? (r?.modded == null ? null : r.modded ? 1 : 0);
  const w = wipeOf(s);
  return w?.kind === 'date' ? -w.at : null;
}

export function PzBrowsePage({ settings, onSettings, active = true }: { settings: Settings; onSettings: (s: Settings) => void; /** On screen (this game chosen, Browse open). */ active?: boolean }) {
  const [filter, setFilter] = useState<PzFilter>(DEFAULT_PZ_FILTER);
  const [freshWipe, setFreshWipe] = useState(false);
  const set = <K extends keyof PzFilter>(k: K) => (v: PzFilter[K]) => setFilter((f) => ({ ...f, [k]: v }));
  const matches = useCallback(
    (s: BrowseServer) => (!freshWipe || isFreshWipe(wipeOf(s))) && matchesPzFilter({ info: s.pz, region: s.region, version: s.version }, filter),
    [filter, freshWipe],
  );
  const b = useServerBrowser<SortKey>({
    game: 'pz',
    settings,
    onSettings,
    active,
    favorites: settings.pzFavorites,
    recent: settings.pzRecent,
    matches,
    sortValue,
    defaultDir: DEFAULT_DIR,
    directConnect: true,
  });
  const filtersActive = !isDefaultPzFilter(filter) || freshWipe || b.commonActive;
  const resetFilters = () => {
    setFilter(DEFAULT_PZ_FILTER);
    setFreshWipe(false);
    b.resetCommon();
  };

  const servers = b.list?.servers;
  const regionCounts = useMemo(() => regionCountsOf(servers), [servers]);
  /** Builds the servers run, most servers first ("42.13.1"): the game joins only servers on its own build. */
  const versionCounts = useMemo(() => countsOf(servers, (s) => s.version), [servers]);

  const activeFilters: ActiveFilter[] = [
    filter.mode !== 'any' && { key: 'mode', label: pvpChoiceLabel(filter.mode), clear: () => set('mode')('any') },
    filter.mods !== 'any' && { key: 'mods', label: pairLabel(MOD_KINDS, filter.mods), clear: () => set('mods')('any') },
    filter.access !== 'any' && { key: 'access', label: t('No whitelist'), clear: () => set('access')('any') },
    filter.version !== 'any' && { key: 'version', label: t('Build {v}', { v: filter.version }), clear: () => set('version')('any') },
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
          <PvpDropdown value={filter.mode} onChange={set('mode')} />
          <Dropdown label={t('Mods')} icon={PuzzleUpright} className="min-w-44 max-w-72" value={filter.mods} onChange={set('mods')} options={opts(MOD_KINDS)} />
          <Dropdown
            label={t('Build')}
            icon={Tag}
            className="min-w-40 max-w-72"
            value={filter.version}
            onChange={set('version')}
            options={[{ value: 'any', label: t('Any build') }, ...versionCounts.map(([v, n]) => ({ value: v, label: v, meta: n.toLocaleString(locale()) }))]}
          />
          <RegionDropdown b={b} value={filter.region} onChange={set('region')} counts={regionCounts} />
        </>
      }
      chips={
        <>
          <Chip label={t('No whitelist')} title={t('Hide servers where only players with an account on the server get in')} checked={filter.access === 'open'} onChange={(on) => set('access')(on ? 'open' : 'any')} />
          <Chip label={t('Fresh wipe')} title={t('Wiped within the last 7 days')} checked={freshWipe} onChange={setFreshWipe} />
        </>
      }
    />
  );

  return (
    <GameBrowserPage
      b={b}
      gameName="Project Zomboid"
      activeFilters={activeFilters}
      filtersActive={filtersActive}
      onReset={resetFilters}
      filters={filters}
      grid={GRID}
      columns={
        <>
          <ColumnHeader from="medium" label={t('Mode')} title={t('PvE: players cannot kill each other. PvP: they can.')} k="mode" sort={b.sort} onSort={b.toggleSort} />
          <ColumnHeader from="wide" label={t('Mods')} title={t('Workshop mods on the server. The game downloads them itself when you join.')} k="mods" sort={b.sort} onSort={b.toggleSort} />
          <ColumnHeader from="wide" label={t('Wiped')} title={t('Last wipe, where the server tells it')} k="wipe" sort={b.sort} onSort={b.toggleSort} />
        </>
      }
      unlistedCells={[`text-right ${MEDIUM_UP}`, `text-right ${WIDE_ONLY}`, `text-right ${WIDE_ONLY}`]}
      renderRow={(p) => <PzRow key={p.server.address} {...p} />}
      renderPanel={(p) => <PzPanel {...p} />}
    />
  );
}

/** One server row; memoised so ping updates only re-render the rows whose values changed. */
const PzRow = memo(function PzRow(props: RowProps) {
  const s = props.server;
  const r = s.pz;
  const wipe = wipeOf(s);
  const fresh = isFreshWipe(wipe);
  return (
    <ServerRow
      {...props}
      grid={GRID}
      whitelist={r?.whitelist}
      subline={
        <>
          {s.region ? ` · ${regionLabel(s.region)}` : ''}
          {s.map ? ` · ${s.map}` : ''}
          {s.version ? ` · ${s.version}` : ''}
          {r?.whitelist ? ` · ${t('Whitelist')}` : ''}
          {/* Narrow list without the mode column: PvE/PvP stays in this line. */}
          {modeShort(r) ? <span className="@lg:hidden"> · {modeShort(r)}</span> : null}
        </>
      }
    >
      <span className={`text-right font-mono text-[13px] ${MEDIUM_UP} ${r?.pvp ? 'text-warn' : ''}`}>{modeShort(r) ?? '–'}</span>
      <span className={`text-right font-mono text-[13px] tabular-nums ${WIDE_ONLY}`}>{modsShort(r) ?? '–'}</span>
      <span className={`text-right font-mono text-[13px] tabular-nums ${WIDE_ONLY} ${fresh ? 'text-good' : 'text-muted'}`} title={wipe ? wipeLabel(wipe) : undefined}>
        {wipeShort(wipe) ?? '–'}
      </span>
    </ServerRow>
  );
});

/** Details column of a Project Zomboid server: the server's description and mod names. */
function PzPanel(props: PanelProps) {
  const { server, listed } = props;
  const r = server.pz;
  const fromText = discordInviteIn(r?.description);
  const address = key(server);
  const [password, setPassword] = useState('');
  const [showMods, setShowMods] = useState(false);
  useEffect(() => {
    setPassword('');
    setShowMods(false);
  }, [address]);

  const wipe = listedWipe(r?.wipeDate) ?? (listed ? wipeOf(listed) : null);
  const unknown = t('unknown');
  // The game's own flag, else the server name ("Whitelist", "WL"), as the lock in the list.
  const whitelist = r?.whitelist ?? (isWhitelistByName(server.name) ? true : null);
  const mods = r?.mods ?? [];
  const facts: Fact[] = [
    [t('Mode'), r?.pvp == null ? unknown : r.pvp ? t('PvP: players can kill each other') : t('PvE: players cannot kill each other')],
    [t('Mods'), modsShort(r) ?? unknown, t('Workshop mods on the server. The game downloads them itself when you join.')],
    [t('Access'), accessLabel(whitelist, server.passwordProtected) ?? unknown, t('Whitelist: only players with an account on the server')],
    [t('Wipe'), wipe ? wipeLabel(wipe) : unknown],
    [t('Map'), server.map || unknown],
    [t('Build'), server.version || unknown, t('Project Zomboid joins only servers on the same build as the game. Steam → Project Zomboid → Properties → Betas picks the build.')],
  ];

  return (
    <DetailsPanel
      {...props}
      facts={facts}
      whitelist={r?.whitelist}
      // The server's Discord, right of Join, as for DayZ; else the first invite in its description (Olli, 2026-12-19).
      discord={server.discord ?? (fromText ? { code: fromText, name: null } : null)}
      badges={
        <>
          {r?.pvp != null && <Badge tone={r.pvp ? 'warn' : 'good'}>{modeShort(r)}</Badge>}
          {isFreshWipe(wipe) && <Badge tone="accent">{t('Fresh wipe')}</Badge>}
        </>
      }
      footer={
        <>
          <p className="text-xs text-muted">{t("Project Zomboid downloads the server's mods itself. GameHub hands the address to Steam, which starts the game and connects.")}</p>
          {r?.whitelist && (
            <Notice tone="warn">
              <TriangleAlert className="mr-1 inline size-4 align-[-3px]" aria-hidden />
              {t('Whitelist server: you need an account from the server team (usually through their Discord) before you can get in.')}
            </Notice>
          )}
          {server.passwordProtected && <Input type="password" placeholder={t('Server password')} value={password} onChange={(e) => setPassword(e.target.value)} />}
        </>
      }
      join={() => steamJoin(server, 'pz', msg('Steam is starting Project Zomboid and connecting to the server.'), server.passwordProtected && password ? password : undefined)}
    >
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
    </DetailsPanel>
  );
}

/** Who gets in: whitelist and/or password; "open to everyone" only when neither applies; null when unknown. */
function accessLabel(whitelist: boolean | null, password: boolean | undefined): string | null {
  if (whitelist && password) return t('Whitelist and password');
  if (whitelist) return t('Whitelist');
  if (password) return t('Password');
  return whitelist === false ? t('Open to everyone') : null;
}
