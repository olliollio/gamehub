import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { BadgeCheck, ClipboardCheck, Tag } from 'lucide-react';
import { DEFAULT_SCUM_FILTER, isDefaultScumFilter, matchesScumFilter, type ScumFilter, type ScumPlaystyle } from '@gamehub/games';
import type { BrowseServer, Settings } from '../../../shared/ipc';
import { api } from '../lib/api';
import { locale, msg, t } from '../lib/i18n';
import { regionLabel } from '../lib/regions';
import { Badge, Chip, Notice } from '../components/ui';
import { PvpDropdown, pvpChoiceLabel } from '../components/PvpDropdown';
import { Dropdown } from '../components/Dropdown';
import type { ActiveFilter } from '../components/SearchBar';
import { isFreshWipe, listedWipe, parseWipe, wipeLabel, type WipeInfo } from '../lib/wipe';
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
 * SCUM server browser, built like the other games' (components/GameBrowser.tsx). SCUM servers
 * are not in Steam's list and do not answer A2S, so everything comes from the list (LauncherDB:
 * official, in-game time, region; play style, wipe date, loot and tags where the server name says
 * so); other wipes are read from server names, as in DayZ. SCUM cannot be told to join a server
 * from outside: Join starts SCUM and copies the server name for the player to paste into the search
 * under "Multiplay" (Olli 2026-12-23: pasting the address into the IP field timed out, the name
 * search joined the same server). The address stays one click away for the IP field.
 */

type SortKey = 'mode' | 'time';
const DEFAULT_DIR: Record<SortKey, 1 | -1> = { mode: 1, time: 1 };

/** Narrow: name, ping, players. Medium: + play style. Wide: + in-game time. */
const GRID =
  'server-columns grid grid-cols-[28px_minmax(0,1fr)_64px_80px_28px] items-center gap-2 @lg:grid-cols-[28px_minmax(0,1fr)_72px_64px_80px_28px] @3xl:grid-cols-[28px_minmax(0,4fr)_var(--played-col,)_72px_64px_64px_96px_32px] @3xl:gap-3';

const KINDS: Array<[ScumFilter['kind'], string]> = [
  ['any', msg('Official + community')],
  ['official', msg('Official servers')],
  ['community', msg('Community servers')],
];
const PLAYSTYLE_SHORT: Record<ScumPlaystyle, string> = { pve: msg('PvE'), pvp: msg('PvP'), pvpve: msg('PvPvE') };
const PLAYSTYLE_HELP: Record<ScumPlaystyle, string> = {
  pve: msg('Players cannot kill each other'),
  pvp: msg('Players can kill each other'),
  pvpve: msg('PvP in some areas or at some times, PvE elsewhere'),
};
const TIME_HELP = msg('Time of day in the game world');

/** Tags of the list shown as badges in the details. */
const TAG_LABELS: Record<string, string> = {
  roleplay: msg('Roleplay'),
  hardcore: msg('Hardcore'),
  beginner: msg('Beginner-friendly'),
  vanilla: msg('Vanilla'),
  modded: msg('Modded'),
};

const playstyleShort = (p: ScumPlaystyle | null | undefined) => (p ? t(PLAYSTYLE_SHORT[p]) : null);

/** Wipe date from the list, else the hint in the server name ("WIPE 10/30"), as in DayZ. */
const wipeOf = (s: { name: string; scum?: { wipeDate?: string | null } | null }): WipeInfo | null => listedWipe(s.scum?.wipeDate) ?? parseWipe(s.name);

function sortValue(s: BrowseServer, k: SortKey): SortValue {
  return k === 'mode' ? (s.scum?.playstyle ?? null) : (s.scum?.gameTime ?? null);
}

export function ScumBrowsePage({ settings, onSettings, active = true }: { settings: Settings; onSettings: (s: Settings) => void; /** On screen (this game chosen, Browse open). */ active?: boolean }) {
  const [filter, setFilter] = useSavedFilter<ScumFilter>('scum', 'filter', DEFAULT_SCUM_FILTER);
  const [freshWipe, setFreshWipe] = useSavedFilter('scum', 'freshWipe', false);
  const set = <K extends keyof ScumFilter>(k: K) => (v: ScumFilter[K]) => setFilter((f) => ({ ...f, [k]: v }));
  const matches = useCallback(
    (s: BrowseServer) => (!freshWipe || isFreshWipe(wipeOf(s))) && matchesScumFilter({ info: s.scum, region: s.region, version: s.version }, filter),
    [filter, freshWipe],
  );
  const b = useServerBrowser<SortKey>({
    game: 'scum',
    settings,
    onSettings,
    active,
    favorites: settings.scumFavorites,
    recent: settings.scumRecent,
    matches,
    sortValue,
    defaultDir: DEFAULT_DIR,
    // No ping answer does not mean offline here (many SCUM hosts drop pings), so those rows stay in place.
    silentIsOffline: false,
  });
  const filtersActive = !isDefaultScumFilter(filter) || freshWipe || b.commonActive;
  const resetFilters = () => {
    setFilter(DEFAULT_SCUM_FILTER);
    setFreshWipe(false);
    b.resetCommon();
  };

  const servers = b.list?.servers;
  const regionCounts = useMemo(() => regionCountsOf(servers), [servers]);
  /** Game versions the servers run, most servers first ("1.3.6.4"). */
  const versionCounts = useMemo(() => countsOf(servers, (s) => s.version), [servers]);

  const activeFilters: ActiveFilter[] = [
    filter.playstyle !== 'any' && { key: 'mode', label: pvpChoiceLabel(filter.playstyle), clear: () => set('playstyle')('any') },
    filter.kind !== 'any' && { key: 'kind', label: pairLabel(KINDS, filter.kind), clear: () => set('kind')('any') },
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
          <PvpDropdown value={filter.playstyle} onChange={set('playstyle')} withPvpve />
          <Dropdown label={t('Server type')} icon={BadgeCheck} className="min-w-44 max-w-72" value={filter.kind} onChange={set('kind')} options={opts(KINDS)} />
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
      chips={<Chip label={t('Fresh wipe')} title={t('Wiped within the last 7 days, going by the server name')} checked={freshWipe} onChange={setFreshWipe} />}
    />
  );

  return (
    <GameBrowserPage
      b={b}
      gameName="SCUM"
      activeFilters={activeFilters}
      filtersActive={filtersActive}
      onReset={resetFilters}
      filters={filters}
      grid={GRID}
      columns={
        <>
          <ColumnHeader from="medium" label={t('Mode')} title={t('Play style the server set: PvE, PvP or PvPvE')} k="mode" sort={b.sort} onSort={b.toggleSort} />
          <ColumnHeader from="wide" label={t('Time')} title={t(TIME_HELP)} k="time" sort={b.sort} onSort={b.toggleSort} />
        </>
      }
      unlistedCells={[`text-right ${MEDIUM_UP}`, `text-right ${WIDE_ONLY}`]}
      renderRow={(p) => <ScumRow key={p.server.address} {...p} />}
      renderPanel={(p) => <ScumPanel {...p} />}
    />
  );
}

/** One server row; memoised so ping updates only re-render the rows whose values changed. */
const ScumRow = memo(function ScumRow(props: RowProps) {
  const s = props.server;
  const r = s.scum;
  const wipe = wipeOf(s);
  const fresh = isFreshWipe(wipe);
  return (
    <ServerRow
      {...props}
      grid={GRID}
      nameMarks={r?.official && <OfficialMark title={t('Official server, run by the makers of SCUM')} />}
      subline={
        <>
          {s.region ? ` · ${regionLabel(s.region)}` : ''}
          {s.map ? ` · ${s.map}` : ''}
          {s.version ? ` · V ${s.version}` : ''}
          {wipe && <span className={fresh ? 'text-good' : ''}> · {wipeLabel(wipe)}</span>}
          {/* Narrow list without the play style column: it stays in this line. */}
          {r?.playstyle ? <span className="@lg:hidden"> · {playstyleShort(r.playstyle)}</span> : null}
        </>
      }
    >
      <span className={`text-right font-mono text-[13px] text-muted ${MEDIUM_UP}`} title={r?.playstyle ? t(PLAYSTYLE_HELP[r.playstyle]) : undefined}>
        {playstyleShort(r?.playstyle) ?? '–'}
      </span>
      <span className={`text-right font-mono text-[13px] tabular-nums text-muted ${WIDE_ONLY}`} title={t(TIME_HELP)}>
        {r?.gameTime ?? '–'}
      </span>
    </ServerRow>
  );
});

const NAME_HINT = msg('Server name copied. In SCUM, open Multiplay, click the search field, paste with Ctrl+V and join the server from the list.');
const PASTE_HINT = msg('Address copied. In SCUM, open Multiplay, click the IP field at the top left, paste with Ctrl+V and press Enter.');

/** Details column of a SCUM server: everything the list knows; Join starts SCUM and copies the server name. */
function ScumPanel(props: PanelProps) {
  const { server, listed } = props;
  const r = server.scum;
  const address = key(server);
  /** What the last Join put on the clipboard: the steps to paste it stay in view. */
  const [copied, setCopied] = useState<'name' | 'address' | null>(null);
  useEffect(() => setCopied(null), [address]);
  // A server known only by its address (direct connect, gone from the list) is joined by address.
  const name = server.name.trim();
  const byName = name !== '' && name !== address;

  async function join() {
    const copiedNow = await navigator.clipboard.writeText(byName ? name : address).then(
      () => true,
      () => false,
    );
    const result = await api.joinServer({ host: server.host, port: server.port, queryPort: server.queryPort, name: server.name, modIds: [] }, 'scum');
    if (!result.ok) return { ok: false, message: { tone: 'bad' as const, text: t(result.error) } };
    setCopied(copiedNow ? (byName ? 'name' : 'address') : null);
    const hint = byName ? NAME_HINT : PASTE_HINT;
    return { ok: true, hint: copiedNow ? hint : undefined, message: copiedNow ? undefined : { tone: 'bad' as const, text: t("The server name could not be copied. Type it into SCUM's search, or paste the address into the IP field.") } };
  }

  const wipe = listed ? wipeOf(listed) : wipeOf(server);
  const unknown = t('unknown');
  const facts: Fact[] = [
    [t('Play style'), r?.playstyle ? t(PLAYSTYLE_SHORT[r.playstyle]) : unknown, r?.playstyle ? t(PLAYSTYLE_HELP[r.playstyle]) : undefined],
    [t('Server type'), r?.official == null ? unknown : r.official ? t('Official server') : t('Community server')],
    [t('Time'), r?.gameTime ?? unknown, t(TIME_HELP)],
    ...(wipe ? [[t('Wipe'), wipeLabel(wipe), r?.wipeDate ? t('Wipe date from the server list') : t('Going by the server name')] as Fact] : []),
    ...(r?.loot ? [[t('Loot'), `×${r.loot.toLocaleString(locale())}`, t('Loot multiplier, going by the server name (×1 = normal)')] as Fact] : []),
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
          {r?.playstyle && <Badge tone={r.playstyle === 'pve' ? 'good' : 'warn'}>{playstyleShort(r.playstyle)}</Badge>}
          {isFreshWipe(wipe) && <Badge tone="accent">{t('Fresh wipe')}</Badge>}
          {r?.tags?.map((tag) => TAG_LABELS[tag] && <Badge key={tag}>{t(TAG_LABELS[tag])}</Badge>)}
        </>
      }
      footer={
        <>
          {copied ? (
            <Notice tone="good">
              <ClipboardCheck className="mr-1 inline size-4 align-[-3px]" aria-hidden />
              {t(copied === 'name' ? NAME_HINT : PASTE_HINT)}
            </Notice>
          ) : (
            <p className="text-xs text-muted">{t('SCUM cannot be told to join a server from outside the game. Join starts SCUM and copies the server name: paste it into the search under Multiplay. The address also works in the IP field there.')}</p>
          )}
          {server.passwordProtected && <p className="text-xs text-muted">{t('This server needs a password. SCUM asks for it when you join.')}</p>}
        </>
      }
      join={join}
    />
  );
}
