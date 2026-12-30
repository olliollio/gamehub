import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { DownloadEstimate, DownloadProgress, GameId, ListSource, ServerDetails, ServerMod } from '../../../shared/ipc';
import { api, formatBytes } from '../lib/api';
import { Check, ChevronRight, Clock, Copy, RefreshCw, Share2, ShieldAlert, Trash2, TriangleAlert, Undo2, Users } from 'lucide-react';
import { StatusIcon } from './StatusIcon';
import { DiscordLogo } from './icons';
import { LONG_WAIT_SECONDS, downloadSeconds, formatWait } from '../lib/eta';
import { useAnimate } from 'motion/react';
import { ProgressBar } from './DownloadManager';
import { rememberModSizes } from '../lib/mod-format';
import { SHOW_BROWSE_EVENT, addServerDownload, getServerDownload, setServerJoin, useServerDownloads } from '../lib/server-downloads';
import { cancelServerDownload, endJoining, endLaunch, getLaunchState, onNotice, showPreparing, startLaunch, useLaunchState } from '../lib/launch';
import { ipDataCredit, regionLabel } from '../lib/regions';
import { useHoverGlide } from './HoverGlide';
import { ModThumb } from './ModThumb';
import { Fold, FoldButton } from './Fold';
import { PlayerChart } from './PlayerChart';
import { RestartAsk, RestartBadge } from './Restart';
import { SlotWatchButton } from './SlotAlerts';
import { Badge, Button, Card, CloseButton, HoldToConfirmButton, Input, Notice, Spinner, StarIcon } from './ui';
import { SortHeader, nextSort, type SortState } from './SortHeader';
import { restartSoon, type RestartPlan } from '../lib/restart';
import { unwatchSlot } from '../lib/slot-watch';
import { isFreshWipe, parseRestartHours, parseWipe, wipeLabel } from '../lib/wipe';
import { locale, msg, t } from '../lib/i18n';
import { isWhitelistByName } from '../lib/access';
import { NEXUS_EDITION } from '../lib/edition';
import { useStreamerMode } from '../lib/streamer-mode';
import { isWebLink, linkParts, websiteToShow } from '../lib/links';
import { Turn } from './Turn';
import { ServerAddress, ServerName, StreamerNote } from './StreamerMode';

interface Props {
  server: ServerDetails;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onRefresh: () => void;
  onJoined: () => void;
  onClose?: () => void;
  /** The player's own note for this server. */
  note?: string;
  /** Names of Steam friends playing on this server. */
  friends?: string[];
  onSaveNote?: (text: string) => void;
  /** Mods of this server were queued for download (the details shown get stale). */
  onDownloadStart?: (workshopIds: string[]) => void;
  /** Join right away once shown (right-click "Join server" in the list); onAutoJoin confirms it was started. */
  autoJoin?: boolean;
  onAutoJoin?: () => void;
  /** Fresh details are being fetched from the server right now (the refresh button spins). */
  updating?: boolean;
  /** The server did not answer just now (why): the details are the server list's. */
  unreachable?: string;
  /** Where the server stands (from the server list), e.g. `eu`. */
  region?: string | null;
  /** LauncherDB's number for the server (from the server list): its player history. */
  listId?: number;
  /** When the server restarts (from the server list). */
  restart?: RestartPlan;
  /** Who sent the server list: decides the IP data credit next to the region. */
  listSource?: ListSource;
  /** Open "Remove this server's mods" once shown (from the list's right-click menu); onRemoveRequest confirms it. */
  removeRequest?: boolean;
  onRemoveRequest?: () => void;
  /** Mods of this server were unsubscribed through it. */
  onModsRemoved?: () => void;
  /** Mods other favourite or played servers need (from the server list), kept by "Remove this server's mods". */
  keepMods?: Set<string>;
}

const STATUS_LABEL: Record<ServerMod['status'], string> = {
  installed: msg('Installed'),
  outdated: msg('Update needed'),
  missing: msg('Missing'),
  downloading: msg('Downloading'),
};

const STATUS_KIND = { installed: 'ok', outdated: 'update', missing: 'missing', downloading: 'downloading' } as const;

function ModStatusIcon({ status, percent }: { status: ServerMod['status']; percent: number | null }) {
  const label = status === 'downloading' && percent !== null ? t('Downloading {percent}%', { percent }) : t(STATUS_LABEL[status]);
  return <StatusIcon kind={STATUS_KIND[status]} label={label} percent={percent} />;
}

type ModSortKey = 'order' | 'name' | 'size' | 'status';

/** Downloads and problems first when sorting by status. */
/** Status sort: what still has to be downloaded comes first (Olli, 2026-12-01). */
const statusRank: Record<ServerMod['status'], number> = { missing: 0, outdated: 1, downloading: 2, installed: 3 };

/** Icon buttons in the header (refresh, close): square tile, accent on hover. */
/** Small icon buttons in the details toolbar. */
/** Toolbar buttons of the details column: same look as its close button (visible at rest, accent when pointed at). */
export const TOOL_BUTTON = 'flex size-8 items-center justify-center cut-button transition-colors hover:bg-close-hover hover:text-close-text-hover';

/** Mods of a download that is still running for this server: shown as queued until Steam reports on them. */
function queuedProgress(ids: string[]): Record<string, DownloadProgress> {
  return Object.fromEntries(ids.map((id) => [id, { workshopId: id, state: 'queued' as const, bytesDone: 0, bytesTotal: 0 }]));
}

export function ServerPanel({ server, isFavorite, onToggleFavorite, onRefresh, onJoined, onClose, note = '', friends, onSaveNote, onDownloadStart, autoJoin = false, onAutoJoin, updating = false, unreachable, region, listId, restart, listSource, removeRequest = false, onRemoveRequest, onModsRemoved, keepMods }: Props) {
  const address = `${server.host}:${server.port}`;
  const streamer = useStreamerMode();
  // A download started for this server earlier (then the player looked at other servers) carries on
  // here: its progress, its Cancel button and a join that waits for it.
  const [progress, setProgress] = useState<Record<string, DownloadProgress>>(() => queuedProgress(getServerDownload(address)?.ids ?? []));
  const [downloading, setDownloading] = useState<string[]>(() => getServerDownload(address)?.ids ?? []);
  /** `undo`: mods a cancelled join subscribed; the notice offers to unsubscribe them again. */
  const [message, setMessage] = useState<{ tone: 'good' | 'warn' | 'bad'; text: string; undo?: string[] } | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [password, setPassword] = useState('');
  const [joining, setJoining] = useState(false);
  const { launch } = useLaunchState();
  /** A game is starting. Not yet while GameHub only checks the server: that is this very join on its way. */
  const launching = launch !== null && launch.phase !== 'joining';
  /** DayZ is already running: ask before closing it for this join. */
  const [askClose, setAskClose] = useState(false);
  /** The server runs another DayZ version: ask before starting a join that will likely fail. */
  const [askVersion, setAskVersion] = useState(false);
  /** The server needs a DLC this Steam account does not own: say so before DayZ refuses the join. */
  const [askDlc, setAskDlc] = useState(false);
  /** The server is about to restart: ask before joining. */
  const [askRestart, setAskRestart] = useState(false);
  /** The server set a password after the details opened: show the field. */
  const [passwordNow, setPasswordNow] = useState(false);
  /** Join was pressed while mods were missing: join by itself once the downloads are done. */
  const [joinQueued, setJoinQueuedState] = useState(() => getServerDownload(address)?.join ?? false);
  function setJoinQueued(join: boolean) {
    setJoinQueuedState(join);
    setServerJoin(address, join);
    if (join) showPreparing();
  }
  // Cancelled on the launch screen, or a newer join took its place.
  const waitingJoin = useServerDownloads().find((d) => d.address === address)?.join;
  useEffect(() => {
    if (waitingJoin === false) setJoinQueuedState(false);
  }, [waitingJoin]);
  /** Join was pressed while the details still came from the list: join once the server itself has answered. */
  const [joinAfterCheck, setJoinAfterCheck] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  /** Mods GameHub downloaded only for this server (null until known): the trash button next to Join removes them. */
  const [onlyMods, setOnlyMods] = useState<string[] | null>(null);
  const [askRemove, setAskRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [closing, setClosing] = useState(false);
  // Missing mods first by default; 'order' = the server's own load order.
  const [sort, setSort] = useState<SortState<ModSortKey>>({ key: 'status', desc: false });
  const modGlide = useHoverGlide<HTMLDivElement>();
  /** Download speed measured on this PC, for "about 12 min" (null until a first download). */
  const [speed, setSpeed] = useState<DownloadEstimate | null>(null);

  useEffect(() => {
    const running = getServerDownload(address);
    setProgress(queuedProgress(running?.ids ?? []));
    setDownloading(running?.ids ?? []);
    setMessage(null);
    setPassword('');
    setAskClose(false);
    setAskVersion(false);
    setAskDlc(false);
    setAskRestart(false);
    setPasswordNow(false);
    setJoinQueuedState(running?.join ?? false);
    setJoinAfterCheck(false);
    setOnlyMods(null);
    setAskRemove(false);
  }, [address]);

  // The slide in and out on a server change lives around the panel (BrowsePage); here only the header
  // lights up briefly in the accent colour.
  const [scope, animate] = useAnimate<HTMLDivElement>();
  useLayoutEffect(() => {
    void animate('[data-flash]', { opacity: [1, 0] }, { duration: 0.9, ease: 'easeOut' });
  }, [server.host, server.port]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => rememberModSizes(server.mods.map((m) => [m.workshopId, m.size])), [server.mods]);

  const mods = useMemo(
    () =>
      server.mods.map((m): ServerMod => {
        const p = progress[m.workshopId];
        if (!p || m.status === 'installed') return m;
        if (p.state === 'installed') return { ...m, status: 'installed' };
        if (p.state === 'downloading' || p.state === 'queued') return { ...m, status: 'downloading' };
        return m;
      }),
    [server.mods, progress],
  );

  // Mods the server has not updated yet (LauncherDB): DayZ may refuse the join until it restarts with them.
  const serverOutdated = useMemo(() => new Set(server.serverOutdatedMods ?? []), [server.serverOutdatedMods]);
  const outdatedNames = useMemo(() => server.mods.filter((m) => serverOutdated.has(m.workshopId)).map((m) => m.name || m.workshopId), [server.mods, serverOutdated]);

  const sortedMods = useMemo(() => {
    if (sort.key === 'order') return mods;
    const dir = sort.desc ? -1 : 1;
    const byName = (a: ServerMod, b: ServerMod) => (a.name || a.workshopId).localeCompare(b.name || b.workshopId);
    return [...mods].sort((a, b) => {
      if (sort.key === 'name') return byName(a, b) * dir;
      const d = sort.key === 'size' ? (a.size ?? 0) - (b.size ?? 0) : statusRank[a.status] - statusRank[b.status];
      return d * dir || byName(a, b);
    });
  }, [mods, sort]);

  // Clicking the active column a third time goes back to the server's own order.
  function sortBy(key: Exclude<ModSortKey, 'order'>) {
    setSort((s) => (s.key === key && s.desc !== (key === 'size') ? { key: 'order', desc: false } : nextSort(s, key, key === 'size')));
  }

  const needed = mods.filter((m) => m.status === 'missing' || m.status === 'outdated');
  const inFlight = mods.filter((m) => m.status === 'downloading');
  const neededSize = needed.reduce((sum, m) => sum + (m.size ?? 0), 0);
  const ready = needed.length === 0 && inFlight.length === 0;
  const missingDlcs = (server.dlcs ?? []).filter((d) => d.owned === false);
  const needsPassword = server.passwordProtected || passwordNow;

  // Asked again when the mod states change (a download ended, mods were removed).
  const idle = downloading.length === 0;
  useEffect(() => {
    if (!idle) return;
    let live = true;
    void api.getServerOnlyMods(address).then((ids) => live && setOnlyMods(ids), () => live && setOnlyMods([]));
    return () => {
      live = false;
    };
  }, [address, server.mods, idle]);
  const removable = useMemo(() => {
    const only = new Set(onlyMods ?? []);
    // GameHub knows a server's mods once it opened it; the server list also knows those of favourites never opened here.
    return mods.filter((m) => only.has(m.workshopId) && m.status === 'installed' && !keepMods?.has(m.workshopId));
  }, [mods, onlyMods, keepMods]);
  const removableSize = removable.reduce((sum, m) => sum + (m.size ?? 0), 0);

  // From the list's right-click menu: open the dialog once it is known what there is to remove.
  useEffect(() => {
    if (!removeRequest || onlyMods === null || server.preview) return;
    onRemoveRequest?.();
    if (removable.length > 0) setAskRemove(true);
    else setMessage({ tone: 'warn', text: t('GameHub did not download any mods that only this server needs.') });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request
  }, [removeRequest, onlyMods, server.preview]);

  /** "Remove this server's mods": unsubscribes the mods GameHub downloaded only for this server. */
  async function removeServerMods() {
    const ids = removable.map((m) => m.workshopId);
    setRemoving(true);
    const result = await api.unsubscribeMods(ids);
    setRemoving(false);
    setAskRemove(false);
    if (!result.ok) return setMessage({ tone: 'bad', text: t(result.error) });
    setMessage({ tone: 'good', text: t('Unsubscribed from {n} mods. Steam removes the files when you close GameHub.', { n: result.value.unsubscribed }) });
    onModsRemoved?.();
    onRefresh();
  }

  useEffect(() => {
    void api.getDownloadEstimate().then(setSpeed);
  }, [downloading.length === 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll Steam for download progress while mods are queued (right away too: the column may open on a running download).
  useEffect(() => {
    if (downloading.length === 0) return;
    let live = true;
    const tick = async () => {
      const [list, estimate] = await Promise.all([api.getDownloadProgress(downloading), api.getDownloadEstimate()]);
      if (!live) return;
      setSpeed(estimate);
      setProgress((prev) => ({ ...prev, ...Object.fromEntries(list.map((p) => [p.workshopId, p])) }));
      if (list.every((p) => p.state === 'installed')) {
        // Remembered first, so the trash button next to Join knows these mods once it asks.
        await api.rememberServerDownloads(address, downloading).catch(() => undefined);
        if (live) setDownloading([]);
      }
    };
    void tick();
    const timer = setInterval(tick, 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [downloading]);

  /** Queues the missing mods; true when GameHub downloads them itself (Steam running). */
  async function download(): Promise<boolean> {
    const ids = needed.map((m) => m.workshopId);
    const result = await api.downloadMods(ids);
    if (!result.ok) {
      setMessage({ tone: 'bad', text: t(result.error) });
      return false;
    }
    if (result.value.viaSteamApp) {
      setMessage({ tone: 'warn', text: t('Steam is not running, so the Workshop pages were opened in Steam. Subscribe there, then refresh.') });
      return false;
    }
    setMessage(null);
    setDownloading((prev) => [...new Set([...prev, ...ids])]);
    addServerDownload(address, server.name, ids);
    onDownloadStart?.(ids);
    setProgress((prev) => ({ ...prev, ...queuedProgress(ids) }));
    return true;
  }

  /** Stops the downloads and a join that waits for them; the notice (below) says what stays. */
  async function cancelJoin() {
    setCancelling(true);
    await cancelServerDownload(address, downloading);
    setCancelling(false);
  }

  // What the launch screen or a cancel left for this server. The notice of a cancel offers an undo that
  // unsubscribes the mods GameHub subscribed for this join (a misclick on "Download & join").
  useEffect(
    () =>
      onNotice(address, (notice) => {
        if (notice.kind === 'message') return setMessage({ tone: notice.tone, text: notice.text });
        const { ids } = notice;
        setJoinQueuedState(false);
        setProgress((prev) => Object.fromEntries(Object.entries(prev).filter(([id, p]) => !ids.includes(id) || p.state === 'installed')));
        setDownloading([]);
        if (notice.kind === 'failed') return setMessage({ tone: 'warn', text: t('Some mods could not be downloaded, so GameHub did not join. Press the button again to retry.') });
        const head = notice.wasJoin ? t('Join cancelled.') : t('Downloads cancelled.');
        setMessage(
          notice.added.length > 0
            ? { tone: 'warn', text: `${head} ${t('Mods that finished downloading stay installed.')}`, undo: notice.added }
            : { tone: 'warn', text: `${head} ${t('Mods that finished downloading stay installed. A mod Steam had already started may still finish in the background.')}` },
        );
      }),
    [address],
  );

  /** Undo after a cancelled join: unsubscribes the mods it added. Mods the player had before stay. */
  async function undoDownload(ids: string[]) {
    setUndoing(true);
    const result = await api.unsubscribeMods(ids);
    setUndoing(false);
    if (!result.ok) return setMessage({ tone: 'bad', text: t(result.error) });
    setProgress((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !ids.includes(id))));
    setMessage({ tone: 'good', text: t('Unsubscribed from {n} mods. Steam removes the files when you close GameHub.', { n: result.value.unsubscribed }) });
    // The removed mods count as missing again.
    onRefresh();
  }

  /** Join button: joins right away when every mod is there, else downloads first and joins after. */
  async function requestJoin(versionConfirmed = false, dlcConfirmed = false, afterCheck = false, restartConfirmed = false) {
    if (joining || launching || closing || joinQueued || (joinAfterCheck && !afterCheck)) return;
    setMessage(null);
    // Mods, DLCs and version come from the server list until the server answers (a second or two):
    // wait for its own answer instead of downloading or joining on old data.
    if (server.preview) {
      setJoinAfterCheck(true);
      return;
    }
    setAskVersion(false);
    setAskDlc(false);
    setAskRestart(false);
    if (server.versionMismatch && !versionConfirmed) {
      endJoining();
      setAskVersion(true);
      return;
    }
    if (missingDlcs.length > 0 && !dlcConfirmed) {
      endJoining();
      setAskDlc(true);
      return;
    }
    // With mods to download first, the restart is most likely over by the time of the join.
    if (ready && !restartConfirmed && restartSoon(restart) !== null) {
      endJoining();
      setAskRestart(true);
      return;
    }
    if (ready) return join(false, true);
    endJoining();
    if (needed.length > 0) {
      if (!(await download())) return;
    } else if (!getServerDownload(address)) {
      // Its mods are downloading for another reason (Mods page, another server): follow them for this join too.
      const ids = inFlight.map((m) => m.workshopId);
      addServerDownload(address, server.name, ids);
      setDownloading((prev) => [...new Set([...prev, ...ids])]);
    }
    setJoinQueued(true);
  }

  // A join pressed during the quick view goes on once the server's live details are in.
  useEffect(() => {
    if (!joinAfterCheck || server.preview) return;
    setJoinAfterCheck(false);
    void requestJoin(false, false, true);
  }, [joinAfterCheck, server.preview]); // eslint-disable-line react-hooks/exhaustive-deps

  // A queued join starts as soon as the last mod is installed.
  useEffect(() => {
    if (!joinQueued || !ready) return;
    // Straight from "Preparing launch" to "Game is starting", also when the player is on another page.
    startLaunch({ game: 'dayz', address, name: server.name, phase: 'joining' });
    window.dispatchEvent(new Event(SHOW_BROWSE_EVENT));
    setJoinQueued(false);
    void join(false, true);
  }, [joinQueued, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  async function closeDayZAndJoin() {
    setAskClose(false);
    setClosing(true);
    const closed = await api.closeDayZ();
    setClosing(false);
    if (!closed.ok) return setMessage({ tone: 'bad', text: t(closed.error) });
    await join(true, true);
  }

  useEffect(() => {
    if (!autoJoin) return;
    onAutoJoin?.();
    // Like the Join button: missing mods download first, then DayZ starts.
    void requestJoin();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request
  }, [autoJoin]);

  async function join(dayzClosed = false, versionConfirmed = false) {
    if (joining || launching || closing) return;
    setMessage(null);
    setAskVersion(false);
    if (server.versionMismatch && !versionConfirmed) {
      endJoining();
      setAskVersion(true);
      return;
    }
    if (!dayzClosed && (await api.getGameStatus()).running) {
      endJoining();
      setAskClose(true);
      return;
    }
    setJoining(true);
    const start = { game: 'dayz', address, name: server.name } as const;
    startLaunch({ ...start, phase: 'joining' });
    // One more look at the server right before DayZ starts: a changed mod list or a new password
    // gets a clear message here instead of DayZ's cryptic one after a long load.
    const shownIds = server.mods.map((m) => m.workshopId);
    const check = await api.checkJoin(server.host, server.port, server.queryPort, shownIds).catch(() => null);
    // Cancelled on the launch screen meanwhile.
    if (getLaunchState().launch?.address !== address) return setJoining(false);
    if (check?.answered && check.passwordProtected && !needsPassword) {
      setJoining(false);
      endLaunch();
      setPasswordNow(true);
      return setMessage({ tone: 'warn', text: t('This server needs a password now. Enter it below, then press Join again.') });
    }
    if (check?.answered && check.missing.length > 0) {
      setJoining(false);
      endLaunch();
      setMessage({
        tone: 'warn',
        text: t('The server changed its mods since you opened it: {n} mods to download. The list is updated, press the button again to download and join.', { n: check.missing.length }),
      });
      onRefresh();
      return;
    }
    startLaunch({ ...start, phase: 'starting' });
    const result = await api.joinServer({
      host: server.host,
      port: server.port,
      queryPort: server.queryPort,
      name: server.name,
      // The server's mods of right now (all installed, checked above), else the ones shown.
      modIds: check?.answered && check.modIds ? check.modIds : shownIds,
      password: password || undefined,
    });
    setJoining(false);
    if (!result.ok) {
      endLaunch();
      return setMessage({ tone: 'bad', text: t(result.error) });
    }
    setMessage({ tone: 'good', text: t('DayZ is starting with {n} mods.', { n: result.value.launchedMods }) });
    unwatchSlot(address);
    onJoined();
  }

  // Overall progress of this download run: every mod queued since it began, finished ones included,
  // so the bar and the totals only grow instead of shrinking each time a mod is done.
  const modById = new Map(mods.map((m) => [m.workshopId, m]));
  const batch = downloading.filter((id) => modById.has(id));
  const sizeOf = (id: string) => progress[id]?.bytesTotal || modById.get(id)?.size || 0;
  const totalAll = batch.reduce((s, id) => s + sizeOf(id), 0);
  const totalDone = batch.reduce((s, id) => s + (modById.get(id)?.status === 'installed' ? sizeOf(id) : Math.min(progress[id]?.bytesDone ?? 0, sizeOf(id))), 0);
  const batchDone = batch.filter((id) => modById.get(id)?.status === 'installed').length;
  const overallPct = totalAll > 0 ? Math.min(100, Math.round((totalDone / totalAll) * 100)) : 0;
  // The mod Steam is fetching right now. Steam marks several mods as "downloading" at once, most of
  // them still at 0 bytes, so the one with bytes coming in wins; then any marked one, then the first.
  const isLoading = (m: ServerMod) => {
    const p = progress[m.workshopId];
    return p?.state === 'downloading' && p.bytesDone > 0 && p.bytesDone < p.bytesTotal;
  };
  const current = inFlight.find(isLoading) ?? inFlight.find((m) => progress[m.workshopId]?.state === 'downloading') ?? inFlight[0];
  const currentProgress = current ? progress[current.workshopId] : undefined;
  // Time hints: before a download from earlier downloads' speed, during one from the live speed.
  const waitSeconds = downloadSeconds(neededSize, speed?.averageBytesPerSecond);
  const leftSeconds = totalAll ? downloadSeconds(totalAll - totalDone, speed?.liveBytesPerSecond || speed?.averageBytesPerSecond) : null;
  const currentPct = currentProgress && currentProgress.bytesTotal > 0 ? Math.round((currentProgress.bytesDone / currentProgress.bytesTotal) * 100) : null;

  return (
    <div ref={scope} className="flex min-h-0 flex-1 flex-col">
    <Card className="flex min-h-0 flex-1 flex-col">
      {/* Details, mod list and note scroll as one; the footer with the buttons always stays visible. */}
      <div className="min-h-0 flex-1 overflow-y-auto">
      {/* Toolbar over the name (Olli, 2026-12-01): favourite and refresh left, close right; name and info get the full width. */}
      <header className="relative border-b border-line">
        <span data-flash aria-hidden className="pointer-events-none absolute inset-0 cut-tab bg-accent/15 opacity-0" />
        {/* Same height and bottom line as the server list's column titles next to it. */}
        <div className="relative flex h-list-head items-center gap-1.5 border-b border-line px-3.5">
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
          {!NEXUS_EDITION && <ShareButton address={`${server.host}:${server.port}`} />}
          {onClose && (
            <CloseButton onClick={onClose} className="ml-auto" />
          )}
        </div>
        <div className="relative px-5 pt-4 pb-5">
        <h2 className="line-clamp-3 font-display text-lg leading-snug font-semibold break-words" title={streamer.name(server.name)}>
          <ServerName real={server.name} />
        </h2>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
          <CopyAddress address={`${server.host}:${server.port}`} />
          <Badge>{server.map}</Badge>
          <Badge tone={server.players >= server.maxPlayers ? 'warn' : 'muted'}>
            {t('{players}/{max} players', { players: server.players, max: server.maxPlayers })}
            {server.queue ? ` · ${t('{n} in queue', { n: server.queue })}` : ''}
          </Badge>
          <Badge>{server.pingMs > 0 || !server.preview ? server.pingMs : '…'} ms</Badge>
          {friends?.length ? (
            <Badge tone="accent" title={streamer.on ? undefined : t('Friends here: {names}', { names: friends.join(', ') })}>
              <Users className="mr-1 size-3" aria-hidden />
              {friends.length === 1 ? streamer.friends(friends) : t('{n} friends', { n: friends.length })}
            </Badge>
          ) : null}
          {server.perspective && <Badge>{server.perspective}</Badge>}
          {server.gameTime && <Badge>{server.gameTime}</Badge>}
          {region && (
            <Badge title={`${t('Server region, going by its IP address')} · ${ipDataCredit(listSource)}`}>{regionLabel(region)}</Badge>
          )}
          {server.passwordProtected && <Badge tone="warn">{t('Password')}</Badge>}
          {isWhitelistByName(server.name) && <Badge tone="warn" title={t('Whitelist (going by the server name)')}>{t('Whitelist')}</Badge>}
          <WipeBadge name={server.name} />
          <RestartBadge plan={restart} hoursByName={parseRestartHours(server.name)} />
          {server.dlcs?.map((d) => (
            <Badge
              key={d.id}
              tone={d.owned === false ? 'warn' : 'muted'}
              title={
                d.owned === false
                  ? t('Needs {dlc}, which your Steam account does not own', { dlc: d.name })
                  : d.owned
                    ? t('Needs {dlc}: you own it', { dlc: d.name })
                    : t('Needs {dlc} (start Steam so GameHub can check that you own it)', { dlc: d.name })
              }
            >
              {d.name.replace('DayZ ', '')} DLC
            </Badge>
          ))}
          {server.suspect?.length ? (
            <Badge tone="warn" title={t('Why: {reasons}', { reasons: server.suspect.map((r) => t(r)).join(' · ') })}>
              <ShieldAlert className="mr-1 size-3" aria-hidden />
              {t('Suspicious')}
            </Badge>
          ) : null}
          <span title={server.versionMismatch ? t('Your DayZ is {version}. Servers on another version usually refuse the join.', { version: server.clientVersion ?? '' }) : undefined}>
            <Badge tone={server.versionMismatch ? 'warn' : 'muted'}>v{server.version}</Badge>
          </span>
        </div>
        </div>
      </header>
      {listId !== undefined && <PlayerChart game="dayz" listId={listId} />}

      {/* Many servers have a mod of their own with their name in it: streamer mode leaves the list out. */}
      {streamer.on ? (
        <StreamerNote />
      ) : (
        <>
          <Fold id="mods" title={mods.length > 0 ? t('Mods ({n})', { n: mods.length }) : t('Mods')}>
            {server.modListUnavailable ? (
              <p className="px-5 pb-5 text-muted">
                {t('This server does not share its mod list, so GameHub cannot check or download its mods. You can still join; if a mod is missing, DayZ will tell you.')}
              </p>
            ) : mods.length === 0 && server.preview ? (
              <p className="flex items-center gap-2 px-5 pb-5 text-muted">
                <Spinner /> {t('Loading the mod list…')}
              </p>
            ) : mods.length === 0 ? (
              <p className="px-5 pb-5 text-muted">{t('This server runs without mods.')}</p>
            ) : (
              <div ref={modGlide.ref} {...modGlide.handlers} className="relative">
              {modGlide.highlight}
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-20 bg-panel text-left font-ui shadow-[0_1px_0_var(--color-line)] text-[11px] uppercase tracking-wide text-muted">
                  <tr>
                    <SortHeader label={t('Mod')} className="px-4 py-2" active={sort.key === 'name'} desc={sort.desc} onClick={() => sortBy('name')} />
                    <SortHeader label={t('Size')} active={sort.key === 'size'} desc={sort.desc} onClick={() => sortBy('size')} />
                    <SortHeader label={t('Status')} className="px-4 py-2" align="right" active={sort.key === 'status'} desc={sort.desc} onClick={() => sortBy('status')} />
                  </tr>
                </thead>
                <tbody>
                  {sortedMods.map((m) => {
                    const p = progress[m.workshopId];
                    const pct = p && p.bytesTotal > 0 ? Math.round((p.bytesDone / p.bytesTotal) * 100) : null;
                    return (
                      <tr key={m.workshopId} data-glide className="relative border-t border-line/60">
                        <td className="px-4 py-2">
                          <span className="flex items-center gap-2.5">
                            <ModThumb workshopId={m.workshopId} size={24} />
                            <button type="button" className="text-left hover:text-accent" onClick={() => api.openWorkshopPage(m.workshopId)}>
                              {m.name || m.workshopId}
                            </button>
                            {serverOutdated.has(m.workshopId) && (
                              <span title={t('The server runs an older version of this mod than the Workshop.')} className="text-warn">
                                <TriangleAlert className="size-3.5" aria-label={t('Older version on the server')} />
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="px-2 py-2 font-mono text-[11px] whitespace-nowrap text-muted">{formatBytes(m.size)}</td>
                        <td className="px-4 py-2">
                          <span className="flex justify-end">
                            <ModStatusIcon status={m.status} percent={pct} />
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            )}
          </Fold>
          {onSaveNote && (
            <div className="border-t border-line px-5 py-4">
              <NoteField key={`${server.host}:${server.port}`} note={note} onSave={onSaveNote} collapsible />
            </div>
          )}
        </>
      )}
      </div>

      {/* Always visible (Olli, 2026-12-01): mod status on its own line, then the buttons. */}
      <footer className="shrink-0 space-y-3 border-t border-line p-5">
        <div className="min-w-0 font-ui text-[13px] text-fine">
          {inFlight.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-baseline gap-2">
                <span className="flex-1 text-xs tracking-wider uppercase">{t('Downloading mods')}</span>
                {batch.length > 1 && (
                  <span className="text-xs text-muted tabular-nums">
                    {Math.min(batchDone + 1, batch.length)} / {batch.length}
                  </span>
                )}
                <span className="text-lg leading-none font-semibold text-ink tabular-nums">{overallPct}%</span>
              </div>
              <ProgressBar value={overallPct} className="h-2" glow />
              <div className="text-xs text-muted tabular-nums">
                {totalAll ? t('{done} of {total}', { done: formatBytes(totalDone), total: formatBytes(totalAll) }) : t('Waiting for Steam…')}
                {leftSeconds !== null && <WaitHint seconds={leftSeconds} left />}
              </div>
              {current && batch.length > 1 && !streamer.on && (
                <div className="pt-1">
                  <div className="flex items-baseline gap-2 text-xs">
                    <span className="min-w-0 flex-1 truncate text-ink" title={current.name || current.workshopId}>
                      {current.name || current.workshopId}
                    </span>
                    {currentPct !== null && <span className="text-muted tabular-nums">{currentPct}%</span>}
                  </div>
                  <ProgressBar value={currentPct ?? 0} className="mt-1 h-0.5" />
                </div>
              )}
              {current && batch.length <= 1 && !streamer.on && (
                <div className="truncate text-xs text-ink" title={current.name || current.workshopId}>
                  {current.name || current.workshopId}
                </div>
              )}
            </div>
          ) : needed.length > 0 ? (
            <>
              {t('{n} mods to download', { n: needed.length })} · {formatBytes(neededSize)}
              {waitSeconds !== null && <WaitHint seconds={waitSeconds} />}
            </>
          ) : server.modListUnavailable ? (
            <span className="text-muted">{t('Mod list not available')}</span>
          ) : server.preview && mods.length === 0 ? (
            <span className="text-muted">{t('Checking the server…')}</span>
          ) : (
            t('All mods are ready.')
          )}
        </div>
        {unreachable && !updating && (
          <Notice tone="warn">{t(unreachable)} {t('These details may be out of date, and joining may fail. Refresh to try again.')}</Notice>
        )}
        {outdatedNames.length > 0 && (
          <Notice tone="warn">
            {t(outdatedNames.length > 1 ? msg('This server runs older versions of {mods}. You may not be able to join until it updates.') : msg('This server runs an older version of {mods}. You may not be able to join until it updates.'), { mods: streamer.on ? t('{n} mods', { n: outdatedNames.length }) : outdatedNames.join(', ') })}
          </Notice>
        )}
        {server.modListIncomplete && (
          <Notice>{t('This server publishes an incomplete mod list. Some mods may still be missing after the download.')}</Notice>
        )}
        {message && (
          <Notice tone={message.tone}>
            {message.text}
            {message.undo && (
              <div className="mt-2 flex justify-end">
                <Button
                  variant="secondary"
                  className="whitespace-nowrap"
                  disabled={undoing}
                  onClick={() => void undoDownload(message.undo!)}
                  title={t('Unsubscribes the mods this download added. Mods you had before are not touched.')}
                >
                  {undoing ? <Spinner /> : <Undo2 className="size-4" aria-hidden />}
                  {t('Undo: remove {n} new mods', { n: message.undo.length })}
                </Button>
              </div>
            )}
          </Notice>
        )}
        {askVersion && (
          <div className="space-y-2 cut-button border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
            <p className="text-warn">
              {t('This server runs DayZ {server}, your game is {client}. DayZ will most likely refuse the connection (version mismatch).', { server: server.version, client: server.clientVersion ?? '' })}{' '}
              {compareVersions(server.version, server.clientVersion) > 0 ? t('Update DayZ in Steam first.') : t('The server has not updated to your version yet.')}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setAskVersion(false)}>
                {t('Cancel')}
              </Button>
              <Button variant="primary" className="whitespace-nowrap" onClick={() => requestJoin(true, false)}>
                {t('Join anyway')}
              </Button>
            </div>
          </div>
        )}
        {askDlc && (
          <div className="space-y-2 cut-button border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
            <p className="text-warn">
              {t(missingDlcs.length > 1 ? msg('This server needs {dlcs}. Your Steam account does not own them, so DayZ will refuse the join.') : msg('This server needs {dlcs}. Your Steam account does not own it, so DayZ will refuse the join.'), { dlcs: missingDlcs.map((d) => d.name).join(` ${t('and')} `) })}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setAskDlc(false)}>
                {t('Cancel')}
              </Button>
              {missingDlcs.map((d) => (
                <Button key={d.id} variant="secondary" className="whitespace-nowrap" onClick={() => void api.openDlcStorePage(d.id)}>
                  {missingDlcs.length > 1 ? t('{dlc} in Steam', { dlc: d.name.replace('DayZ ', '') }) : t('Open in Steam store')}
                </Button>
              ))}
              <Button variant="ghost" className="whitespace-nowrap" onClick={() => requestJoin(true, true)}>
                {t('Join anyway')}
              </Button>
            </div>
          </div>
        )}
        {askRestart && <RestartAsk plan={restart} onCancel={() => setAskRestart(false)} onJoin={() => void requestJoin(true, true, false, true)} />}
        {askClose && (
          <div className="flex items-center gap-3 cut-button border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
            <span className="min-w-0 flex-1 text-warn">{t('DayZ is already running. Close it and join this server?')}</span>
            <Button variant="ghost" className="shrink-0" onClick={() => setAskClose(false)}>
              {t('Cancel')}
            </Button>
            <Button variant="primary" className="shrink-0 whitespace-nowrap" onClick={closeDayZAndJoin}>
              {t('Close DayZ and join')}
            </Button>
          </div>
        )}
        <SlotWatchButton game="dayz" server={server} />
        {needsPassword && (
          <Input type="password" placeholder={t('Server password')} value={password} onChange={(e) => setPassword(e.target.value)} />
        )}
        <div className="flex items-center gap-3">
          {(joinQueued || (inFlight.length > 0 && downloading.length > 0)) && (
            <Button
              variant="ghost"
              className="shrink-0"
              disabled={cancelling}
              onClick={cancelJoin}
              title={joinQueued ? t('Stop this join. Downloaded mods stay installed.') : t('Stop the downloads. Finished mods stay installed.')}
            >
              {joinQueued ? t('Cancel join') : t('Cancel')}
            </Button>
          )}
          {needed.length > 0 && !joinQueued && (
            <Button variant="secondary" className="flex-1 whitespace-nowrap" onClick={() => void download()}>
              {t('Download {n} mods', { n: needed.length })}
            </Button>
          )}
          <Button
            variant="primary"
            className="flex-1 whitespace-nowrap"
            disabled={joinQueued || joinAfterCheck || joining || closing || launching}
            onClick={() => requestJoin()}
            title={ready ? undefined : t('Downloads the missing mods, then joins by itself')}
          >
            {joining || closing || joinQueued || joinAfterCheck ? <Spinner /> : null}{' '}
            {closing ? t('Closing DayZ…') : joinAfterCheck ? t('Checking server…') : joinQueued ? t('Joins after download…') : ready ? t('Join server') : needed.length > 0 ? t('Download & join') : t('Join after download')}
          </Button>
          {/* Right of Join (Olli, 2026-12-16): removes the mods GameHub downloaded only for this server. */}
          {removable.length > 0 && !joinQueued && inFlight.length === 0 && (
            <button
              type="button"
              onClick={() => setAskRemove(true)}
              title={`${t("Remove this server's mods…")} ${t('{n} mods', { n: removable.length })} · ${formatBytes(removableSize)}`}
              aria-label={t("Remove this server's mods…")}
              className="flex size-9 shrink-0 items-center justify-center cut-button bg-panel-2 text-muted transition hover:bg-bad/20 hover:text-bad"
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          )}
          {/* The server's Discord, right of Join (Olli, 2026-12-01); only when a confirmed invite is known. */}
          {server.discord && (
            <button
              type="button"
              onClick={() => api.openDiscordInvite(server.discord!.code)}
              title={streamer.on ? t("Open the server's Discord") : `Discord${server.discord.name ? `: ${server.discord.name}` : ''} (discord.gg/${server.discord.code})`}
              aria-label={server.discord.name && !streamer.on ? t("Open the server's Discord, {name}", { name: server.discord.name }) : t("Open the server's Discord")}
              className="flex size-9 shrink-0 items-center justify-center cut-button bg-discord text-discord-ink transition hover:brightness-110"
            >
              <DiscordLogo className="size-5" aria-hidden />
            </button>
          )}
        </div>
      </footer>
      {askRemove && removable.length > 0 && (
        <RemoveServerModsDialog mods={removable} size={removableSize} busy={removing} onCancel={() => setAskRemove(false)} onConfirm={() => void removeServerMods()} />
      )}
    </Card>
    </div>
  );
}

/**
 * "Remove this server's mods": the mods GameHub downloaded for this server that none of the player's
 * favourites or played servers needs. Mods the player had before are never in it.
 */
function RemoveServerModsDialog({ mods, size, busy, onCancel, onConfirm }: { mods: ServerMod[]; size: number; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const [showList, setShowList] = useState(false);
  const streamer = useStreamerMode();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/50" onClick={onCancel}>
      <div className="w-[460px] max-w-full cut-box border border-box-line bg-panel p-5 shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t("Remove this server's mods…")}>
        <h2 className="text-lg font-semibold">{t("Remove this server's mods?")}</h2>
        <p className="mt-2 text-sm text-muted">
          {t('GameHub downloaded these mods for this server, and none of your favorites or played servers needs them. Mods you had before stay. Steam deletes the files when you close GameHub.')}
        </p>
        <div className="mt-4 cut-button bg-panel-2 px-4 py-3">
          <div className="font-mono text-2xl font-semibold tabular-nums">
            {formatBytes(size)} <span className="text-sm font-normal text-muted">{t('freed')}</span>
          </div>
          <button type="button" onClick={() => setShowList((v) => !v)} className="mt-1 flex items-center gap-1 font-ui text-[12px] text-muted hover:text-ink">
            <ChevronRight className={`size-3.5 transition-transform ${showList ? 'rotate-90' : ''}`} aria-hidden />
            {t('{n} mods to remove', { n: mods.length })}
          </button>
          {showList && !streamer.on && (
            <ul className="mt-2 max-h-56 overflow-auto pr-1 text-sm">
              {[...mods]
                .sort((a, b) => (b.size ?? 0) - (a.size ?? 0))
                .map((m) => (
                  <li key={m.workshopId} className="flex items-center gap-2.5 py-1">
                    <ModThumb workshopId={m.workshopId} size={20} />
                    <span className="min-w-0 flex-1 truncate">{m.name || m.workshopId}</span>
                    <span className="font-mono text-[11px] text-muted">{formatBytes(m.size)}</span>
                  </li>
                ))}
            </ul>
          )}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel}>
            {t('Cancel')}
          </Button>
          <HoldToConfirmButton disabled={busy} title={t('Hold to remove')} onConfirm={onConfirm}>
            {busy ? <Spinner /> : null} {t('Hold to remove {n} mods', { n: mods.length })}
          </HoldToConfirmButton>
        </div>
      </div>
    </div>
  );
}

/** Wipe hint from the server name, e.g. "Wiped 2 days ago". */
function WipeBadge({ name }: { name: string }) {
  const wipe = parseWipe(name);
  if (!wipe) return null;
  return (
    <span title={wipe.kind === 'date' ? t('Wiped on {date}, going by the server name', { date: new Date(wipe.at).toLocaleDateString(locale()) }) : t('Going by the server name')}>
      <Badge tone={isFreshWipe(wipe) ? 'good' : 'muted'}>{wipeLabel(wipe)}</Badge>
    </span>
  );
}

/** Compares `1.30.164423`-style versions: > 0 when `a` is newer than `b`. */
function compareVersions(a: string, b: string | null | undefined): number {
  const pa = a.split('.').map(Number);
  const pb = (b ?? '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** " · about 12 min", highlighted with a clock when it takes an hour or more. */
function WaitHint({ seconds, left = false }: { seconds: number; left?: boolean }) {
  const long = seconds >= LONG_WAIT_SECONDS;
  return (
    <span className={long ? 'text-warn' : undefined} title={long ? t('Long download. A server with fewer missing mods gets you playing sooner.') : t('Estimate from your earlier downloads')}>
      {' · '}
      {long && <Clock className="mr-1 mb-0.5 inline size-3.5" aria-hidden />}
      {left ? t('{time} left', { time: formatWait(seconds) }) : formatWait(seconds)}
    </span>
  );
}

/**
 * A personal note on a server ("base near Zelen", "good admins"); saved when the field loses focus.
 * `collapsible`: the title opens and closes the field; it starts closed unless a note exists.
 */
export function NoteField({ note, onSave, collapsible = false }: { note: string; onSave: (text: string) => void; collapsible?: boolean }) {
  const [text, setText] = useState(note);
  const [saved, setSaved] = useState(false);
  const [open, setOpen] = useState(!collapsible || note.trim() !== '');
  const [focusOnOpen, setFocusOnOpen] = useState(false);
  useEffect(() => setText(note), [note]);

  function save() {
    if (text.trim() === note.trim()) return;
    onSave(text);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  const title = (
    <>
      {t('Your note')} {saved && <span className="normal-case text-good">{t('saved')}</span>}
    </>
  );

  return (
    <div>
      {collapsible ? (
        <FoldButton
          open={open}
          onClick={() => {
            setFocusOnOpen(!open);
            setOpen(!open);
          }}
        >
          {title}
        </FoldButton>
      ) : (
        <span className="mb-1 flex items-center gap-2 text-xs uppercase tracking-wide text-muted">{title}</span>
      )}
      {open && (
        <textarea
          aria-label={t('Your note')}
          value={text}
          maxLength={500}
          rows={3}
          autoFocus={focusOnOpen}
          onChange={(e) => setText(e.target.value)}
          onBlur={save}
          placeholder={t('Only you see this, e.g. base near Zelenogorsk, good admins')}
          className={`${collapsible ? 'mt-2 ' : ''}w-full resize-none cut-button border border-line bg-field px-3 py-2 text-sm text-ink outline-none placeholder:text-muted/60 focus:border-accent`}
        />
      )}
    </div>
  );
}

/** Copies a link to the server that Discord shows as a card, with "Open in GameHub" on its page. */
export function ShareButton({ address, game }: { address: string; game?: GameId }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), 1800);
    return () => clearTimeout(timer);
  }, [state]);
  const label = state === 'copied' ? t('Link copied: paste it in Discord or a chat') : state === 'failed' ? t('This server cannot be shared') : t('Copy share link');
  return (
    <button
      type="button"
      onClick={async () => {
        const link = await api.shareLink(address, game).catch(() => null);
        if (!link) return setState('failed');
        await navigator.clipboard.writeText(link);
        setState('copied');
      }}
      title={label}
      aria-label={label}
      className={`${TOOL_BUTTON} bg-close ${state === 'copied' ? 'text-accent' : 'text-close-text'}`}
    >
      {state === 'copied' ? <Check className="size-4" aria-hidden /> : <Share2 className="size-4" aria-hidden />}
    </button>
  );
}

/** Server address that copies itself on click (and can still be selected by hand). */
/** The server's Discord as a button right of Join; opens the invite in the browser. */
export function DiscordButton({ code, name }: { code: string; name?: string | null }) {
  const streamer = useStreamerMode();
  return (
    <button
      type="button"
      onClick={() => api.openDiscordInvite(code)}
      title={streamer.on ? t("Open the server's Discord") : `Discord${name ? `: ${name}` : ''} (discord.gg/${code})`}
      aria-label={name && !streamer.on ? t("Open the server's Discord, {name}", { name }) : t("Open the server's Discord")}
      className="flex size-9 shrink-0 items-center justify-center cut-button bg-discord text-discord-ink transition hover:brightness-110"
    >
      <DiscordLogo className="size-5" aria-hidden />
    </button>
  );
}

/**
 * A server's own description (Project Zomboid, 7 Days to Die): selectable text, full height (the
 * details column scrolls), its links clickable. The server's website gets a row of its own with a copy
 * button, unless the text or the Discord button already has it (Olli, 2026-12-23).
 */
export function ServerDescription({ text, website }: { text?: string | null; website?: string | null }) {
  const site = websiteToShow(website, text);
  if (!text && !site) return null;
  return (
    <div className="space-y-2 border-t border-line px-5 py-4 text-sm">
      {text && <p className="whitespace-pre-line break-words text-muted select-text">{linkParts(text).map((p, i) => (p.url ? <WebLink key={i} url={p.url} text={p.text} /> : p.text))}</p>}
      {site && <CopyLink url={site} />}
    </div>
  );
}

/** A link the server's owner wrote: opens in the browser. Pointing at it shows the real address. */
function WebLink({ url, text }: { url: string; text: string }) {
  if (!isWebLink(url)) return text;
  const open = () => void api.openServerLink(url);
  return (
    // Not an <a>: a middle click would load the page inside GameHub. Not a <button>: its text could not be selected.
    <span
      role="link"
      tabIndex={0}
      title={new URL(url).href}
      onClick={() => window.getSelection()?.isCollapsed !== false && open()}
      onKeyDown={(e) => e.key === 'Enter' && open()}
      className="cursor-pointer wrap-anywhere underline decoration-muted/50 underline-offset-2 outline-none hover:text-accent hover:decoration-accent focus-visible:text-accent focus-visible:decoration-accent"
    >
      {text}
    </span>
  );
}

function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <p className="flex items-center gap-2 text-xs text-muted">
      <span className="min-w-0 truncate font-mono select-text">
        <WebLink url={url} text={url} />
      </span>
      <button
        type="button"
        className="flex shrink-0 items-center gap-1 hover:text-accent"
        title={t('Copy link')}
        aria-label={t('Copy link')}
        onClick={async () => {
          await navigator.clipboard.writeText(url);
          setCopied(true);
        }}
      >
        {copied ? (
          <span className="flex items-center gap-1 font-ui text-[11px] text-accent">
            <Check className="size-3" aria-hidden />
            {t('Copied')}
          </span>
        ) : (
          <Copy className="size-3.5" aria-hidden />
        )}
      </button>
    </p>
  );
}

export function CopyAddress({ address }: { address: string }) {
  const streamer = useStreamerMode();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(address);
        setCopied(true);
      }}
      title={t('Copy address')}
      className="group -ml-1 inline-flex items-center gap-1.5 rounded px-1 py-0.5 font-mono text-[11px] select-text hover:bg-panel-2 hover:text-ink"
    >
      <ServerAddress real={address} />
      {copied ? (
        <span className="flex items-center gap-1 font-ui text-[11px] text-accent">
          <Check className="size-3" aria-hidden />
          {t('Copied')}
        </span>
      ) : (
        <Copy className="size-3 opacity-50 group-hover:opacity-100" aria-hidden />
      )}
    </button>
  );
}
