import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DownloadQueueItem, ModCheckResult, ModOverview, ModOverviewEntry } from '../../../shared/ipc';
import { api, formatBytes, formatDate } from '../lib/api';
import { formatAgo } from '../lib/ago';
import { openDownloads, percent, takeCheckAllRequest } from '../lib/mod-format';
import { Button, Card, Checkbox, HoldToConfirmButton, HoldToDeleteButton, Input, Notice, Spinner } from '../components/ui';
import { useDownloadQueue } from '../components/DownloadManager';
import { useHoverGlide } from '../components/HoverGlide';
import { showContextMenu, showMenuBelow } from '../components/ContextMenu';
import { ModThumb } from '../components/ModThumb';
import { StatusIcon } from '../components/StatusIcon';
import { ListTabs, type ListTab } from '../components/ListTabs';
import { ArrowDownToLine, ChevronRight, Copy, Eraser, ExternalLink, FolderOpen, RefreshCw, RotateCw, ShieldCheck, Trash2, Wrench } from 'lucide-react';
import { SortHeader, nextSort, type SortState } from '../components/SortHeader';
import { locale, t } from '../lib/i18n';
import { useStreamerMode } from '../lib/streamer-mode';
import { Turn } from '../components/Turn';

type Filter = 'all' | 'attention' | 'recent' | 'unused90' | 'never' | 'favorites';
type SortKey = 'name' | 'status' | 'size' | 'lastUsed' | 'updated';

const DAY = 24 * 60 * 60 * 1000;

interface Row extends ModOverviewEntry {
  queue: DownloadQueueItem | undefined;
}

/** Download state from the live queue wins over the (slower) overview. */
function isBusy(row: Row): boolean {
  return row.queue?.state === 'queued' || row.queue?.state === 'downloading';
}

function needsAttention(row: Row): boolean {
  if (isBusy(row) || row.removalPending) return false;
  if (row.queue?.state === 'failed') return true;
  if (row.queue?.state === 'done') return false;
  return row.attention !== null;
}

/** Lower = more urgent. Sorting by status puts problems and running downloads on top. */
function statusRank(row: Row): number {
  const q = row.queue?.state;
  if (q === 'failed') return 0;
  if (q === 'downloading') return 1;
  if (q === 'queued') return 2;
  if (row.removalPending) return 7;
  if (q === 'done') return 6;
  if (row.attention === 'missing') return 3;
  if (row.attention === 'outdated') return 4;
  if (row.subscribed === false) return 5;
  if (row.update === 'unknown') return 8;
  return 9;
}

/**
 * GameHub only sees joins made through GameHub. A mod counts as unused for 90 days when its last
 * join is that old, or when it was never used and GameHub has been watching for 90 days. Without
 * the second condition every mod would look unused on the first day.
 */
function matchesFilter(row: Row, filter: Filter, now: number, usageSince: number): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'attention':
      return needsAttention(row);
    case 'recent':
      return row.lastUsed !== null && now - row.lastUsed < 7 * DAY;
    case 'unused90':
      return row.installed && (row.lastUsed !== null ? now - row.lastUsed >= 90 * DAY : now - usageSince >= 90 * DAY);
    case 'never':
      return row.installed && row.lastUsed === null;
    case 'favorites':
      return row.requiredByFavorites.length > 0;
  }
}

export function ModsPage() {
  const streamer = useStreamerMode();
  const serverNames = (names: string[]) => (streamer.on ? t('{n} servers', { n: names.length }) : names.join(', '));
  const [overview, setOverview] = useState<ModOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<SortState<SortKey>>({ key: 'name', desc: false });
  const rowGlide = useHoverGlide<HTMLDivElement>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<{ tone: 'good' | 'warn' | 'bad'; text: string } | null>(null);
  const [checks, setChecks] = useState<ModCheckResult[] | null>(null);
  /** Number of mods whose files are being checked right now (0 = none). */
  const [checking, setChecking] = useState(0);
  const [confirmUnsub, setConfirmUnsub] = useState<string[] | null>(null);
  const [cleanUp, setCleanUp] = useState(false);
  const [queue] = useDownloadQueue();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setOverview(await api.getModOverview());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // The "Steam is not running" note goes away by itself: while Steam is missing, look every 5 s
  // and reload the mod list once Steam is there.
  const steamMissing = overview ? !overview.steamReady : false;
  useEffect(() => {
    if (!steamMissing) return;
    const timer = setInterval(async () => {
      const env = await api.getEnvironment().catch(() => null);
      if (env?.steamApiReady) void load();
    }, 5_000);
    return () => clearInterval(timer);
  }, [steamMissing, load]);

  // Re-read the overview when a download finishes, so sizes and update states are fresh.
  const doneCount = queue?.items.filter((i) => i.state === 'done').length ?? 0;
  const lastDone = useRef(doneCount);
  useEffect(() => {
    if (doneCount > lastDone.current) void load();
    lastDone.current = doneCount;
  }, [doneCount, load]);

  const now = Date.now();
  const since = overview?.usageSince ?? now;
  const rows: Row[] = useMemo(() => {
    const byId = new Map((queue?.items ?? []).map((i) => [i.workshopId, i]));
    return (overview?.mods ?? []).map((m) => ({ ...m, queue: byId.get(m.workshopId) }));
  }, [overview, queue]);

  const counts = useMemo(() => {
    const c = { all: rows.length, attention: 0, recent: 0, unused90: 0, never: 0, favorites: 0, unused90Size: 0 };
    for (const r of rows) {
      for (const f of ['attention', 'recent', 'unused90', 'never', 'favorites'] as const) if (matchesFilter(r, f, now, since)) c[f]++;
      if (matchesFilter(r, 'unused90', now, since)) c.unused90Size += r.size;
    }
    return c;
  }, [rows, now, since]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter(
      (r) => matchesFilter(r, filter, now, since) && (!q || (r.name ?? '').toLowerCase().includes(q) || r.workshopId.includes(q)),
    );
    const dir = sort.desc ? -1 : 1;
    const byName = (a: Row, b: Row) => (a.name ?? a.workshopId).localeCompare(b.name ?? b.workshopId);
    return list.sort((a, b) => {
      let d = 0;
      if (sort.key === 'size') d = a.size - b.size;
      else if (sort.key === 'lastUsed') d = (a.lastUsed ?? 0) - (b.lastUsed ?? 0);
      else if (sort.key === 'updated') d = a.timeUpdated - b.timeUpdated;
      else if (sort.key === 'status') d = statusRank(a) - statusRank(b);
      else return byName(a, b) * dir;
      // Ties keep alphabetical order whatever the direction.
      return d * dir || byName(a, b);
    });
  }, [rows, filter, search, sort, now, since]);

  // Another tab, search or order is another list: start at its top, like the server lists.
  const scroller = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [filter, search, sort]);

  const attentionRows = rows.filter(needsAttention);
  const selectedRows = rows.filter((r) => selected.has(r.workshopId) && !r.removalPending);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function queueDownloads(ids: string[]) {
    if (ids.length === 0) return;
    const result = await api.queueModDownloads(ids);
    if (!result.ok) return setMessage({ tone: 'bad', text: t(result.error) });
    if (result.value.viaSteamApp) {
      setMessage({ tone: 'warn', text: t('Steam is not running, so the Workshop pages were opened in Steam. Subscribe there, then reload.') });
    } else {
      setMessage({ tone: 'good', text: t('{n} mods added to the downloads.', { n: ids.length }) });
      openDownloads();
    }
  }

  async function runChecks(ids: string[]) {
    setChecks(null);
    setChecking(ids.length);
    try {
      setChecks(await api.checkMods(ids));
    } finally {
      setChecking(0);
    }
  }

  // Started from Settings → "Check all mod files".
  useEffect(() => {
    if (overview && takeCheckAllRequest()) void runChecks(overview.mods.filter((m) => m.installed).map((m) => m.workshopId));
  }, [overview]); // eslint-disable-line react-hooks/exhaustive-deps

  async function unsubscribe(ids: string[]) {
    setConfirmUnsub(null);
    const result = await api.unsubscribeMods(ids);
    if (!result.ok) return setMessage({ tone: 'bad', text: t(result.error) });
    setSelected(new Set());
    setMessage({ tone: 'good', text: t('Unsubscribed from {n} mods. Steam removes the files when you close GameHub.', { n: result.value.unsubscribed }) });
    await load();
  }

  function sortBy(key: SortKey) {
    // Numbers and dates start with the biggest/newest; name and status start at the top of the list.
    setSort((s) => nextSort(s, key, key === 'size' || key === 'lastUsed' || key === 'updated'));
  }

  // Mods already being removed can't be selected; they are greyed out and ignore clicks.
  const selectable = visible.filter((r) => !r.removalPending);
  const allVisibleSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.workshopId));
  const failedChecks = checks?.filter((c) => !c.ok) ?? [];
  const filterTabs: ListTab<Filter>[] = [
    { id: 'all', label: t('All mods'), count: counts.all },
    { id: 'attention', label: t('Needs attention'), count: counts.attention, countTone: 'warn' },
    { id: 'recent', label: t('Used this week'), count: counts.recent },
    { id: 'unused90', label: t('Unused 90+ days'), count: counts.unused90 },
    { id: 'never', label: t('Not used via GameHub'), count: counts.never },
    { id: 'favorites', label: t('Needed by favorites'), count: counts.favorites },
  ];

  return (
    <div className="flex h-full flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">{t('Mods')}</h1>
        {overview && (
          <span className="font-ui text-[11px] uppercase tracking-wide text-muted">
            {t('{n} mods', { n: overview.mods.length })} · {t('{size} on disk', { size: formatBytes(overview.totalSize) })}
          </span>
        )}
      </div>

      <div className="-mt-1 mb-3 flex flex-wrap items-center gap-3">
        <Input placeholder={t('Search name or Workshop id')} value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-80" />
        {attentionRows.length > 0 && (
          <Button
            variant="primary"
            onClick={() => queueDownloads(attentionRows.map((r) => r.workshopId))}
            title={t('{n} mods need attention: {summary}', { n: attentionRows.length, summary: summarizeAttention(attentionRows) })}
          >
            <Wrench className="size-4" aria-hidden />
            {t('Fix all ({n})', { n: attentionRows.length })}
          </Button>
        )}
        <Button variant="secondary" onClick={() => setCleanUp(true)} disabled={!overview} title={t("Remove mods you don't need, to free disk space")}>
          <Eraser className="size-4" aria-hidden />
          {t('Clean up')}
        </Button>
        <Button variant="secondary" className="px-2.5!" onClick={openDownloads} title={t('Downloads')} aria-label={t('Downloads')}>
          <ArrowDownToLine className="size-4" aria-hidden />
        </Button>
        <Button variant="secondary" className="px-2.5!" onClick={load} disabled={loading} title={t('Reload mods')} aria-label={t('Reload mods')}>
          <Turn on={loading}>
            <RefreshCw className="size-4" aria-hidden />
          </Turn>
        </Button>
      </div>

      {overview && !overview.steamReady && (
        <Notice>{t('Steam is not running. GameHub can show your installed mods, but cannot download, update or unsubscribe until Steam is open.')}</Notice>
      )}
      {overview?.updateCheckFailed && <Notice>{t('The Steam Workshop could not be reached, so update states are unknown.')}</Notice>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      {checking > 0 && (
        <Notice tone="accent">
          <span className="inline-flex items-center gap-2">
            <Spinner /> {t('Checking the files of {n} mods…', { n: checking })}
          </span>
        </Notice>
      )}
      {checks && (
        <Notice tone={failedChecks.length > 0 ? 'bad' : 'good'}>
          <div className="flex items-start gap-3">
            <div className="flex-1">
              {failedChecks.length === 0 ? (
                t('{n} mods checked, no problems found.', { n: checks.length })
              ) : (
                <>
                  <div>
                    {t('{failed} of {n} mods have problems:', { failed: failedChecks.length, n: checks.length })}
                  </div>
                  <ul className="mt-1 list-disc pl-5">
                    {failedChecks.slice(0, 8).map((c) => (
                      <li key={c.workshopId}>
                        {rows.find((r) => r.workshopId === c.workshopId)?.name ?? c.workshopId}: {c.problems.map((p) => t(p)).join(' ')}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            {failedChecks.length > 0 && (
              <Button variant="primary" onClick={() => queueDownloads(failedChecks.map((c) => c.workshopId))}>
                {t('Repair ({n})', { n: failedChecks.length })}
              </Button>
            )}
            <Button variant="ghost" onClick={() => setChecks(null)}>
              {t('Dismiss')}
            </Button>
          </div>
        </Notice>
      )}

      {selectedRows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 cut-box border border-box-line bg-panel-2 px-4 py-2 font-ui text-[13px]">
          <span className="mr-2">
            {t('{n} selected', { n: selectedRows.length })} · {formatBytes(selectedRows.reduce((s, r) => s + r.size, 0))}
          </span>
          <Button onClick={() => queueDownloads(selectedRows.map((r) => r.workshopId))}>{t('Download / update')}</Button>
          <Button onClick={() => runChecks(selectedRows.filter((r) => r.installed).map((r) => r.workshopId))}>{t('Check files')}</Button>
          <Button variant="danger" onClick={() => setConfirmUnsub(selectedRows.map((r) => r.workshopId))}>
            {t('Unsubscribe ({n})', { n: selectedRows.length })}
          </Button>
          <div className="flex-1" />
          <Button variant="ghost" onClick={() => setSelected(new Set())}>
            {t('Clear selection')}
          </Button>
        </div>
      )}

      {/* Same tabs as the server list: they sit right on top of the list box, the active one merges into it. */}
      <div className="flex min-h-0 flex-1 flex-col">
        <ListTabs tabs={filterTabs} value={filter} onChange={setFilter} label={t('Which mods')} />
        {/* Narrow window: less important columns hide (container width), Actions stays pinned on the right. */}
        <Card ref={scroller} className="@container min-h-0 flex-1 overflow-auto rounded-tl-none">
          {(filter === 'unused90' || filter === 'never') && overview && (
            <p className="border-b border-line/60 px-4 py-2.5 text-xs text-muted">
              {t('GameHub counts joins through GameHub since {date}. Mods you used with another launcher count as never used here.', { date: new Date(overview.usageSince).toLocaleDateString(locale()) })}
              {filter === 'unused90' && now - overview.usageSince < 90 * DAY && ` ${t('Mods never used through GameHub show up here once GameHub has watched for 90 days.')}`}
              {filter === 'unused90' && counts.unused90 > 0 && ` ${t('Removing all {n} would free {size}.', { n: counts.unused90, size: formatBytes(counts.unused90Size) })}`}
            </p>
          )}
          {!overview ? (
            <div className="flex items-center gap-2 p-5 text-muted">
              <Spinner /> {t('Scanning Steam libraries…')}
            </div>
          ) : visible.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted">
              {rows.length === 0 ? t('No mods yet. Join a modded server or subscribe on the Steam Workshop.') : t('No mods match this search or filter.')}
            </div>
          ) : (
            <div ref={rowGlide.ref} {...rowGlide.handlers} className="relative">
            {rowGlide.highlight}
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-panel text-left font-ui text-[11px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="w-10 py-2 pl-4">
                    <Checkbox
                      label={t('Select all shown mods')}
                      checked={allVisibleSelected}
                      onChange={() =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          for (const r of selectable) allVisibleSelected ? next.delete(r.workshopId) : next.add(r.workshopId);
                          return next;
                        })
                      }
                    />
                  </th>
                  <SortHeader label={t('Mod')} active={sort.key === 'name'} desc={sort.desc} onClick={() => sortBy('name')} />
                  <SortHeader label={t('Status')} active={sort.key === 'status'} desc={sort.desc} onClick={() => sortBy('status')} />
                  <SortHeader label={t('Size')} active={sort.key === 'size'} desc={sort.desc} onClick={() => sortBy('size')} />
                  <SortHeader label={t('Last used')} active={sort.key === 'lastUsed'} desc={sort.desc} onClick={() => sortBy('lastUsed')} className="hidden @5xl:table-cell px-3 py-2" />
                  {/* Wider on big windows, so server names fit; the Mod column gives up the room (Olli, 14.12.). */}
                <th className="hidden @4xl:table-cell w-64 max-w-64 @7xl:w-[26rem] @7xl:max-w-[26rem] px-3 py-2 font-medium">{t('Used on')}</th>
                  <SortHeader label={t('Updated')} active={sort.key === 'updated'} desc={sort.desc} onClick={() => sortBy('updated')} className="hidden @6xl:table-cell px-3 py-2" />
                  <th className="sticky right-0 bg-panel px-4 py-2 text-right font-medium">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr
                    key={r.workshopId}
                    onContextMenu={(e) =>
                      showContextMenu(e, [
                        !isBusy(r) &&
                          (r.attention === 'missing' || r.attention === 'outdated' || r.queue?.state === 'failed') && {
                            label: r.attention === 'outdated' ? t('Update') : t('Download'),
                            icon: ArrowDownToLine,
                            onSelect: () => queueDownloads([r.workshopId]),
                          },
                        r.installed && { label: t('Open mod folder'), icon: FolderOpen, onSelect: () => void api.openModFolder(r.workshopId) },
                        { label: t('Open Workshop page'), icon: ExternalLink, onSelect: () => void api.openWorkshopPage(r.workshopId) },
                        { label: t('Copy Workshop id'), icon: Copy, onSelect: () => void navigator.clipboard.writeText(r.workshopId) },
                        r.installed && { label: t('Check files'), icon: ShieldCheck, onSelect: () => void runChecks([r.workshopId]) },
                        !r.removalPending && r.subscribed !== false && 'separator',
                        !r.removalPending && r.subscribed !== false && { label: t('Unsubscribe…'), icon: Trash2, danger: true, onSelect: () => setConfirmUnsub([r.workshopId]) },
                      ])
                    }
                    aria-disabled={r.removalPending || undefined}
                    data-glide={r.removalPending ? 'off' : ''}
                    className={`relative border-t border-line/60 ${
                      r.removalPending ? 'pointer-events-none opacity-50 select-none' : selected.has(r.workshopId) ? 'bg-panel-2' : ''
                    }`}
                  >
                    <td className="py-2 pl-4">
                      <Checkbox label={t('Select {name}', { name: r.name ?? r.workshopId })} checked={selected.has(r.workshopId)} onChange={() => toggle(r.workshopId)} />
                    </td>
                    <td className="w-full max-w-0 px-3 py-2">
                      <div className="flex items-center gap-3">
                        <ModThumb workshopId={r.workshopId} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate" title={r.name ?? r.workshopId}>
                            {r.name ?? <span className="text-muted">{t('Unnamed mod')}</span>}
                          </div>
                          <div className="font-mono text-[11px] text-muted">{r.workshopId}</div>
                          {/* Only while the "Used on" column is hidden (narrow window); otherwise it would say the same twice. */}
                          {needsAttention(r) && (
                            <div className="@4xl:hidden">
                              <NeededFor row={r} />
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <StatusCell row={r} />
                    </td>
                    <td className="px-3 py-2 font-mono text-[13px] whitespace-nowrap text-muted tabular-nums">{formatBytes(r.size)}</td>
                    <td className="hidden @5xl:table-cell px-3 py-2 font-mono text-[13px] whitespace-nowrap text-muted tabular-nums" title={r.joins ? t('{n} joins through GameHub', { n: r.joins }) : undefined}>
                      {formatAgo(r.lastUsed, now)}
                    </td>
                    <td className="hidden @4xl:table-cell w-64 max-w-64 @7xl:w-[26rem] @7xl:max-w-[26rem] px-3 py-2 text-xs text-muted">
                      {r.requiredByFavorites.length > 0 && <div className="truncate text-accent" title={serverNames(r.requiredByFavorites)}>★ {serverNames(r.requiredByFavorites)}</div>}
                      {r.usedOn.length > 0 && <div className="mt-0.5 truncate font-ui text-[11px]" title={serverNames(r.usedOn)}>{serverNames(r.usedOn)}</div>}
                      {r.usedOn.length === 0 && r.requiredByFavorites.length === 0 && '–'}
                    </td>
                    <td className="hidden @6xl:table-cell px-3 py-2 font-mono text-[13px] whitespace-nowrap text-muted tabular-nums">{formatDate(r.timeUpdated)}</td>
                    <td className={`sticky right-0 px-4 py-2 text-right ${selected.has(r.workshopId) ? 'bg-panel-2' : ''}`}>
                      <RowActions
                        row={r}
                        onDownload={() => queueDownloads([r.workshopId])}
                        onCheck={() => runChecks([r.workshopId])}
                        onUnsubscribe={() => setConfirmUnsub([r.workshopId])}
                        onDelete={() => void unsubscribe([r.workshopId])}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </Card>
      </div>

      {cleanUp && overview && (
        <CleanUpDialog
          rows={rows}
          steamReady={overview.steamReady}
          onCancel={() => setCleanUp(false)}
          onConfirm={(ids) => {
            setCleanUp(false);
            void unsubscribe(ids);
          }}
        />
      )}
      {confirmUnsub && (
        <ConfirmUnsubscribe
          rows={rows.filter((r) => confirmUnsub.includes(r.workshopId))}
          onCancel={() => setConfirmUnsub(null)}
          onConfirm={() => unsubscribe(confirmUnsub)}
        />
      )}
    </div>
  );
}

/** Servers a mod is needed for: favourites first, then servers joined or opened in GameHub. */
function neededFor(row: Row): string[] {
  return [...new Set([...row.requiredByFavorites, ...row.usedOn])];
}

/** Shown under mods that need attention, so it is clear which server the fix is for. */
function NeededFor({ row }: { row: Row }) {
  const servers = neededFor(row);
  const streamer = useStreamerMode();
  if (servers.length === 0) {
    return <div className="mt-0.5 text-xs text-muted">{t('Not needed by any server you opened in GameHub')}</div>;
  }
  if (streamer.on) return <div className="mt-0.5 truncate text-xs text-warn">{t('Needed for {servers}', { servers: t('{n} servers', { n: servers.length }) })}</div>;
  const shown = servers.slice(0, 2);
  return (
    <div className="mt-0.5 truncate text-xs text-warn" title={servers.join(', ')}>
      {t('Needed for {servers}', { servers: shown.join(', ') })}
      {servers.length > shown.length ? ` ${t('+{n} more', { n: servers.length - shown.length })}` : ''}
    </div>
  );
}

function summarizeAttention(rows: Row[]): string {
  const outdated = rows.filter((r) => r.queue?.state !== 'failed' && r.attention === 'outdated').length;
  const missing = rows.filter((r) => r.queue?.state !== 'failed' && r.attention === 'missing').length;
  const failed = rows.filter((r) => r.queue?.state === 'failed' || r.attention === 'failed').length;
  return [outdated && t('{n} to update', { n: outdated }), missing && t('{n} not installed', { n: missing }), failed && t('{n} failed', { n: failed })].filter(Boolean).join(', ');
}

function StatusCell({ row }: { row: Row }) {
  const q = row.queue;
  if (row.removalPending) return <StatusIcon kind="removed" label={t('Removed when GameHub closes')} />;
  if (q?.state === 'downloading') {
    const pct = q.bytesTotal > 0 ? percent(q.bytesDone, q.bytesTotal) : null;
    return <StatusIcon kind="downloading" label={pct !== null ? t('Downloading {percent}%', { percent: pct }) : t('Starting…')} percent={pct} />;
  }
  if (q?.state === 'queued') return <StatusIcon kind="queued" label={t('Queued')} />;
  if (q?.state === 'failed') return <StatusIcon kind="failed" label={q.message ? t('Download failed: {reason}', { reason: t(q.message) }) : t('Download failed')} />;
  if (q?.state === 'done') return <StatusIcon kind="ok" label={q.kind === 'update' ? t('Updated') : t('Installed')} />;
  if (row.attention === 'missing') return <StatusIcon kind="missing" label={t('Not installed')} />;
  if (row.attention === 'outdated') return <StatusIcon kind="update" label={t('Update available')} />;
  if (row.subscribed === false) return <StatusIcon kind="unsubscribed" label={t('Not subscribed')} />;
  if (row.update === 'unknown') return <StatusIcon kind="unknown" label={t('Update state unknown')} />;
  return <StatusIcon kind="ok" label={t('Up to date')} />;
}

function RowActions({
  row,
  onDownload,
  onCheck,
  onUnsubscribe,
  onDelete,
}: {
  row: Row;
  onDownload: () => void;
  onCheck: () => void;
  onUnsubscribe: () => void;
  onDelete: () => void;
}) {
  const primary = isBusy(row)
    ? null
    : row.queue?.state === 'failed'
      ? t('Retry')
      : row.attention === 'missing'
        ? t('Download')
        : row.attention === 'outdated'
          ? t('Update')
          : null;

  return (
    <div className="inline-flex items-center gap-1">
      {primary && (
        <Button variant="primary" className="px-2.5 py-1 text-xs" onClick={onDownload}>
          {primary}
        </Button>
      )}
      {/* Always in the same spot, right of Update, so it lines up in every row. */}
      {!row.removalPending && row.subscribed !== false ? (
        <HoldToDeleteButton
          onConfirm={onDelete}
          label={t('Delete {name}', { name: row.name ?? row.workshopId })}
          title={t('Hold to delete: unsubscribes on Steam, the files are removed when GameHub closes')}
        />
      ) : (
        <span className="size-8 shrink-0" aria-hidden />
      )}
      <Button
        variant="ghost"
        className="px-2 py-1 text-xs"
        aria-label={t('More actions')}
        title={t('More actions')}
        onClick={(e) =>
          showMenuBelow(e.currentTarget, [
            row.installed && { label: t('Check files'), icon: ShieldCheck, onSelect: onCheck },
            row.installed && { label: t('Re-download from Steam'), icon: RotateCw, onSelect: onDownload },
            row.installed && { label: t('Open mod folder'), icon: FolderOpen, onSelect: () => void api.openModFolder(row.workshopId) },
            { label: t('Open Workshop page'), icon: ExternalLink, onSelect: () => void api.openWorkshopPage(row.workshopId) },
            { label: t('Copy Workshop id'), icon: Copy, onSelect: () => void navigator.clipboard.writeText(row.workshopId) },
            !row.removalPending && row.subscribed !== false && 'separator',
            !row.removalPending && row.subscribed !== false && { label: t('Unsubscribe…'), icon: Trash2, danger: true, onSelect: onUnsubscribe },
          ])
        }
      >
        •••
      </Button>
    </div>
  );
}

/**
 * "Clean up": unsubscribes every installed mod that no kept server needs, to free disk space.
 * Played = joined through GameHub at least once (mods used only via other launchers don't count).
 */
function CleanUpDialog({ rows, steamReady, onCancel, onConfirm }: { rows: Row[]; steamReady: boolean; onCancel: () => void; onConfirm: (ids: string[]) => void }) {
  const [keepFavorites, setKeepFavorites] = useState(true);
  const [keepPlayed, setKeepPlayed] = useState(true);
  const [keepMaps, setKeepMaps] = useState(true);
  const [showList, setShowList] = useState(false);
  const removable = rows.filter((r) => r.installed && r.subscribed !== false && !r.removalPending && !isBusy(r));
  const favoriteCount = removable.filter((r) => r.requiredByFavorites.length > 0).length;
  const playedCount = removable.filter((r) => r.lastUsed !== null || r.joins > 0).length;
  const mapCount = removable.filter((r) => r.isMap).length;
  const candidates = removable
    .filter((r) => !(keepFavorites && r.requiredByFavorites.length > 0))
    .filter((r) => !(keepPlayed && (r.lastUsed !== null || r.joins > 0)))
    .filter((r) => !(keepMaps && r.isMap))
    .sort((a, b) => b.size - a.size);
  const size = candidates.reduce((s, r) => s + r.size, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/50" onClick={onCancel}>
      <div className="w-[500px] max-w-full cut-box border border-box-line bg-panel p-5 shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('Clean up mods')}>
        <h2 className="text-lg font-semibold">{t('Clean up mods')}</h2>
        <p className="mt-2 text-sm text-muted">
          {t("Removes the mods you don't need right now. Steam deletes their files when you close GameHub, and GameHub downloads a mod again when a server needs it.")}
        </p>
        <div className="mt-4 flex flex-col gap-2.5 text-sm">
          <label className="flex cursor-pointer items-center gap-2.5">
            <Checkbox label={t('Keep mods of favorite servers')} checked={keepFavorites} onChange={setKeepFavorites} />
            {t('Keep mods of favorite servers')} <span className="font-ui text-[12px] text-muted">{favoriteCount}</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5">
            <Checkbox label={t('Keep mods of servers I played')} checked={keepPlayed} onChange={setKeepPlayed} />
            {t('Keep mods of servers I played')} <span className="font-ui text-[12px] text-muted">{playedCount}</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5" title={t('Map mods are big downloads (Deer Isle, Namalsk, …)')}>
            <Checkbox label={t('Keep maps')} checked={keepMaps} onChange={setKeepMaps} />
            {t('Keep maps')} <span className="font-ui text-[12px] text-muted">{mapCount}</span>
          </label>
        </div>
        <div className="mt-4 cut-button bg-panel-2 px-4 py-3">
          <div className="font-mono text-2xl font-semibold tabular-nums">
            {formatBytes(size)} <span className="text-sm font-normal text-muted">{t('freed')}</span>
          </div>
          <button
            type="button"
            onClick={() => setShowList((v) => !v)}
            disabled={candidates.length === 0}
            className="mt-1 flex items-center gap-1 font-ui text-[12px] text-muted hover:text-ink disabled:hover:text-muted"
          >
            <ChevronRight className={`size-3.5 transition-transform ${showList ? 'rotate-90' : ''}`} aria-hidden />
            {t('{n} mods to remove', { n: candidates.length })}
          </button>
          {showList && candidates.length > 0 && (
            <ul className="mt-2 max-h-56 overflow-auto pr-1 text-sm">
              {candidates.map((r) => (
                <li key={r.workshopId} className="flex items-center gap-2.5 py-1">
                  <ModThumb workshopId={r.workshopId} size={20} />
                  <span className="min-w-0 flex-1 truncate">{r.name ?? r.workshopId}</span>
                  <span className="font-mono text-[11px] text-muted">{formatBytes(r.size)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {keepPlayed && <p className="mt-3 text-xs text-muted">{t('Mods you only used through another launcher count as not played.')}</p>}
        {!steamReady && (
          <Notice tone="warn">{t('Steam is not running. Start Steam to remove mods.')}</Notice>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel}>
            {t('Cancel')}
          </Button>
          <HoldToConfirmButton
            disabled={candidates.length === 0 || !steamReady}
            title={t('Hold to remove')}
            onConfirm={() => onConfirm(candidates.map((r) => r.workshopId))}
          >
            {t('Hold to remove {n} mods', { n: candidates.length })}
          </HoldToConfirmButton>
        </div>
      </div>
    </div>
  );
}

function ConfirmUnsubscribe({ rows, onCancel, onConfirm }: { rows: Row[]; onCancel: () => void; onConfirm: () => void }) {
  const size = rows.reduce((s, r) => s + r.size, 0);
  const favs = rows.filter((r) => r.requiredByFavorites.length > 0);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/50" onClick={onCancel}>
      <div className="w-[460px] max-w-full cut-box border border-box-line bg-panel p-5 shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('Unsubscribe')}>
        <h2 className="text-lg font-semibold">
          {t('Unsubscribe from {n} mods?', { n: rows.length })}
        </h2>
        <p className="mt-2 text-sm text-muted">
          {t('They are removed from your Steam Workshop subscriptions. Steam deletes the files ({size}) when you close GameHub. You can download them again any time.', { size: formatBytes(size) })}
        </p>
        {rows.length <= 6 && (
          <ul className="mt-3 list-disc pl-5 text-sm">
            {rows.map((r) => (
              <li key={r.workshopId}>{r.name ?? r.workshopId}</li>
            ))}
          </ul>
        )}
        {favs.length > 0 && (
          <Notice tone="warn">
            {t('{n} of them are needed by your favorite servers. GameHub downloads them again when you join.', { n: favs.length })}
          </Notice>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel}>
            {t('Cancel')}
          </Button>
          <Button variant="danger" onClick={onConfirm}>
            {t('Unsubscribe')}
          </Button>
        </div>
      </div>
    </div>
  );
}
