import { ArrowDownToLine, ArrowUpToLine, Gauge, ListX, RotateCw, SkipForward, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DownloadQueueAction, DownloadQueueItem, DownloadQueueView } from '../../../shared/ipc';
import { api, formatBytes } from '../lib/api';
import { OPEN_DOWNLOADS_EVENT, formatEta, formatSpeed, modSize, percent } from '../lib/mod-format';
import { AnimatePresence, motion } from 'motion/react';
import { Badge, CloseButton } from './ui';
import { t } from '../lib/i18n';
import { useStreamerMode } from '../lib/streamer-mode';
import { ServerName } from './StreamerMode';
import { showServer, useServerDownloads, type ServerDownload } from '../lib/server-downloads';
import { useLaunchState } from '../lib/launch';
import { usePreparing } from '../lib/preparing';
import { LaunchPill } from './LaunchPill';

const POLL_BUSY_MS = 1000;
const POLL_IDLE_MS = 4000;

/** Polls the download queue; faster while something is running. */
export function useDownloadQueue(): [DownloadQueueView | null, (action: DownloadQueueAction, id?: string) => Promise<void>] {
  const [view, setView] = useState<DownloadQueueView | null>(null);
  // A server's downloads count from the click on, before the queue shows them.
  const following = useServerDownloads().length > 0;
  const busy = following || (!!view && view.active + view.queued > 0);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const next = await api.getDownloadQueue();
      if (alive) setView(next);
    };
    void tick();
    const timer = setInterval(tick, busy ? POLL_BUSY_MS : POLL_IDLE_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [busy]);

  const act = useCallback(async (action: DownloadQueueAction, id?: string) => {
    setView(await api.controlDownloads(action, id));
  }, []);

  return [view, act];
}

/**
 * Bytes still to download for every open mod, waiting ones included. Steam reports a mod's size only
 * once it starts, so waiting mods count with the size the interface already knows (server details);
 * Steam's own total alone jumped up and down as mods started and finished (Olli, 2026-12-16).
 */
function bytesLeft(view: DownloadQueueView): number {
  const own = view.items
    .filter((i) => i.state === 'queued' || i.state === 'downloading')
    .reduce((sum, i) => sum + Math.max(0, modSize(i.workshopId, i.bytesTotal) - i.bytesDone), 0);
  return Math.max(own, view.bytesRemaining);
}

/**
 * Mods of the current download run: every mod that was queued since the queue was last empty.
 * Keeps the overall bar steady (finished mods still count) instead of shrinking as mods finish.
 */
function useBatch(items: DownloadQueueItem[]) {
  const batch = useRef(new Set<string>());
  const busy = items.some((i) => i.state === 'queued' || i.state === 'downloading');
  if (!busy) batch.current.clear();
  for (const i of items) if (i.state === 'queued' || i.state === 'downloading') batch.current.add(i.workshopId);
  const members = items.filter((i) => batch.current.has(i.workshopId) && i.state !== 'skipped');
  const finished = members.filter((i) => i.state === 'done' || i.state === 'failed').length;
  const total = members.reduce((s, i) => s + modSize(i.workshopId, i.bytesTotal), 0);
  const got = members.reduce((s, i) => s + (i.state === 'done' ? modSize(i.workshopId, i.bytesTotal) : i.bytesDone), 0);
  return { busy, count: members.length, finished, total, got };
}

/**
 * Shows what is downloading and opens the manager. `compact`: a small button for the top bar,
 * a pill with percentage, bar and speed while something downloads.
 */
export function DownloadDock({ compact = false }: { compact?: boolean }) {
  const [view, act] = useDownloadQueue();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_DOWNLOADS_EVENT, show);
    return () => window.removeEventListener(OPEN_DOWNLOADS_EVENT, show);
  }, []);

  // "Preparing launch" shrunk with "Keep browsing": its button stands here instead of the download button.
  const { minimised } = useLaunchState();
  const small = useServerDownloads().find((d) => d.join && d.address === minimised);
  const preparing = usePreparing(small, view);

  const items = view?.items ?? [];
  const open_ = items.filter((i) => i.state === 'queued' || i.state === 'downloading');
  const done = items.filter((i) => i.state === 'done').length;
  const batch = useBatch(items);
  // The item Steam is fetching now: bytes coming in, else the first one handed to Steam.
  const current = open_.find((i) => i.state === 'downloading' && i.bytesDone > 0) ?? open_.find((i) => i.state === 'downloading') ?? open_[0];
  const overall = percent(batch.got, batch.total);
  const speed = view?.speed ?? 0;
  const left = Math.max(batch.total - batch.got, view ? bytesLeft(view) : 0);
  const eta = speed > 0 && left > 0 ? left / speed : null;

  if (compact) {
    const busy = open_.length > 0;
    const failed = view?.failed ?? 0;
    const tip = busy
      ? [t('Downloading {percent}%', { percent: overall }), current && (current.name ?? t('Mod {id}', { id: current.workshopId })), left > 0 && t('{size} left', { size: formatBytes(left) }), eta !== null && `~${formatEta(eta)}`].filter(Boolean).join(' · ')
      : failed > 0
        ? t('Downloads: {n} failed', { n: failed })
        : t('Downloads');
    // Only there once this session has downloads (queued, running, finished or failed); "Clear finished" hides it again.
    // Next to the launch button only when something failed: the retry is in the manager.
    const show = small ? failed > 0 : items.length > 0 || failed > 0;
    return (
      <>
        {small && <LaunchPill download={small} preparing={preparing} />}
        <AnimatePresence initial={false}>
          {view && show && (
            <motion.button
              key="downloads"
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.85 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              type="button"
              onClick={() => setOpen(true)}
              title={tip}
              aria-label={tip}
              className={
                busy
                  ? 'flex h-10 items-center gap-2.5 cut-button bg-accent/10 px-3 font-mono text-[13px] text-ink tabular-nums shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_35%,transparent)] transition-colors hover:bg-accent/15'
                  : 'relative flex size-10 items-center justify-center cut-button bg-panel text-muted transition-colors hover:bg-panel-2 hover:text-ink'
              }
            >
              <ArrowDownToLine className={`size-4 ${busy ? 'text-accent' : ''}`} strokeWidth={2.25} aria-hidden />
              {busy ? (
                <>
                  <span>
                    {overall}
                    <span className="text-muted">%</span>
                  </span>
                  <ProgressBar value={overall} className="h-1 w-20" />
                  {speed > 0 && <span className="text-[11px] whitespace-nowrap text-muted">{formatSpeed(speed)}</span>}
                </>
              ) : (
                failed > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-bad" aria-hidden />
              )}
            </motion.button>
          )}
        </AnimatePresence>
        {open && view && <DownloadPanel view={view} act={act} onClose={() => setOpen(false)} />}
      </>
    );
  }

  return (
    <>
      {view && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={
            open_.length > 0
              ? 'group mb-3 w-full cut-box bg-accent/10 p-3 text-left shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_35%,transparent)] transition-colors hover:bg-accent/15'
              : 'mb-3 w-full cut-box border border-box-line bg-panel-2 px-3 py-2 text-left text-xs hover:bg-line'
          }
          title={t('Open the download manager')}
        >
          {open_.length > 0 ? (
            <>
              <div className="flex items-center gap-1.5 font-mono text-[10px] tracking-wider text-accent uppercase">
                <ArrowDownToLine className="size-3.5" strokeWidth={2.25} />
                <span className="flex-1">{t('Downloading')}</span>
                {batch.count > 1 && (
                  <span className="text-muted">
                    {Math.min(batch.finished + 1, batch.count)}/{batch.count}
                  </span>
                )}
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="font-mono text-2xl leading-none font-semibold text-ink tabular-nums">
                  {overall}
                  <span className="text-sm text-muted">%</span>
                </span>
                {speed > 0 && <span className="font-mono text-[11px] whitespace-nowrap text-muted tabular-nums">{formatSpeed(speed)}</span>}
              </div>
              <ProgressBar value={overall} className="mt-2 h-2" glow />
              {current && (
                <div className="mt-2.5 min-w-0">
                  <div className="flex items-baseline gap-2 text-xs">
                    <span className="min-w-0 flex-1 truncate text-ink" title={current.name ?? current.workshopId}>
                      {current.name ?? t('Mod {id}', { id: current.workshopId })}
                    </span>
                    {current.bytesTotal > 0 && batch.count > 1 && (
                      <span className="font-mono text-[11px] text-muted tabular-nums">{percent(current.bytesDone, current.bytesTotal)}%</span>
                    )}
                  </div>
                  {batch.count > 1 && <ProgressBar value={percent(current.bytesDone, current.bytesTotal)} className="mt-1 h-0.5" />}
                </div>
              )}
              {(left > 0 || eta !== null) && (
                <div className="mt-2 font-mono text-[11px] text-muted tabular-nums">
                  {[left > 0 && t('{size} left', { size: formatBytes(left) }), eta !== null && `~${formatEta(eta)}`].filter(Boolean).join(' · ')}
                </div>
              )}
            </>
          ) : (
            <div className="flex items-center gap-2">
              <ArrowDownToLine className="size-3.5 text-muted" aria-hidden />
              <span className="flex-1 text-ink">{t('Downloads')}</span>
              {view && view.failed > 0 ? <Badge tone="bad">{t('{n} failed', { n: view.failed })}</Badge> : done > 0 ? <Badge tone="good">{t('{n} done', { n: done })}</Badge> : null}
            </div>
          )}
        </button>
      )}
      {open && view && <DownloadPanel view={view} act={act} onClose={() => setOpen(false)} />}
    </>
  );
}

function DownloadPanel({ view, act, onClose }: { view: DownloadQueueView; act: (a: DownloadQueueAction, id?: string) => Promise<void>; onClose: () => void }) {
  const active = view.items.filter((i) => i.state === 'downloading');
  const waiting = view.items.filter((i) => i.state === 'queued');
  const failed = view.items.filter((i) => i.state === 'failed');
  const finished = view.items.filter((i) => i.state === 'done' || i.state === 'skipped');
  const running = active.length + waiting.length;
  const left = bytesLeft(view);
  // Which server each mod is downloaded for (started in a server's details column).
  const servers = useServerDownloads();
  const streamer = useStreamerMode();
  const serverOf = new Map(servers.flatMap((d) => d.ids.map((id) => [id, streamer.name(d.name)] as const)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-scrim/40" onClick={onClose}>
      <aside className="flex h-full w-[440px] max-w-full flex-col bg-panel shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('Downloads')}>
        <header className="flex items-start gap-3 border-b border-line px-5 pt-5 pb-4">
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-lg font-semibold">{t('Downloads')}</h2>
            <p className="mt-0.5 font-ui text-[11px] tracking-wide text-muted uppercase tabular-nums">
              {running > 0
                ? [t('{n} in progress', { n: running }), left > 0 && t('{size} left', { size: formatBytes(left) }), view.speed > 0 && formatSpeed(view.speed)].filter(Boolean).join(' · ')
                : t('Nothing is downloading')}
            </p>
          </div>
          <CloseButton title={t('Close (Esc)')} onClick={onClose} />
        </header>

        {!view.steamReady && (
          <p className="border-b border-line bg-warn/10 px-5 py-2 font-ui text-[13px] text-warn">{t('Steam is not running. Downloads start once Steam is open.')}</p>
        )}

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
          {servers.length > 0 && (
            <div className="space-y-2">
              {servers.map((d) => (
                <ServerCard
                  key={d.address}
                  download={d}
                  items={view.items}
                  onShow={() => {
                    showServer(d.address);
                    onClose();
                  }}
                />
              ))}
            </div>
          )}

          {active.map((item) => (
            <div key={item.workshopId} className="cut-box bg-accent/10 p-3 shadow-[inset_3px_0_0_var(--color-accent)]">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <ItemTitle item={item} server={serverOf.get(item.workshopId)} />
                </div>
                <IconButton title={t('Skip this mod')} onClick={() => act('skip', item.workshopId)}>
                  <SkipForward className="size-4" />
                </IconButton>
              </div>
              <ProgressBar value={percent(item.bytesDone, item.bytesTotal)} className="mt-2 h-2" glow />
              <div className="mt-2 flex flex-wrap items-center gap-x-3 font-ui text-[11px] text-muted tabular-nums">
                <span className="text-ink">{item.bytesTotal > 0 ? `${percent(item.bytesDone, item.bytesTotal)}%` : ''}</span>
                <span>{item.bytesTotal > 0 ? `${formatBytes(item.bytesDone)} / ${formatBytes(item.bytesTotal)}` : t('Waiting for Steam…')}</span>
                {item.speed > 0 && <span>{formatSpeed(item.speed)}</span>}
                {item.etaSeconds !== null && <span>{t('{time} left', { time: formatEta(item.etaSeconds) })}</span>}
              </div>
            </div>
          ))}

          {waiting.length > 0 && (
            <Section title={t('Waiting')} count={waiting.length} action={<IconButton title={t('Clear the queue')} onClick={() => act('clearQueue')}><ListX className="size-4" /></IconButton>}>
              {waiting.map((item, index) => (
                <Row key={item.workshopId} item={item} server={serverOf.get(item.workshopId)}>
                  {index > 0 && !item.priority && (
                    <IconButton title={t('Download next')} onClick={() => act('prioritize', item.workshopId)}>
                      <ArrowUpToLine className="size-4" />
                    </IconButton>
                  )}
                  <IconButton title={t('Remove from the queue')} onClick={() => act('remove', item.workshopId)}>
                    <X className="size-4" />
                  </IconButton>
                </Row>
              ))}
            </Section>
          )}

          {failed.length > 0 && (
            <Section
              title={t('Failed')}
              count={failed.length}
              action={failed.length > 1 ? <IconButton title={t('Retry all')} onClick={() => act('retryFailed')}><RotateCw className="size-4" /></IconButton> : null}
            >
              {failed.map((item) => (
                <Row key={item.workshopId} item={item} message={item.message} tone="bad">
                  <IconButton title={t('Retry')} onClick={() => act('retry', item.workshopId)}>
                    <RotateCw className="size-4" />
                  </IconButton>
                  <IconButton title={t('Remove')} onClick={() => act('remove', item.workshopId)}>
                    <X className="size-4" />
                  </IconButton>
                </Row>
              ))}
            </Section>
          )}

          {finished.length > 0 && (
            <Section title={t('Finished')} count={finished.length} action={<IconButton title={t('Clear finished')} onClick={() => act('clearFinished')}><ListX className="size-4" /></IconButton>}>
              {finished.map((item) => (
                <Row key={item.workshopId} item={item} message={item.message} plain>
                  {item.state === 'skipped' ? <Badge>{t('Skipped')}</Badge> : <Badge tone="good">{item.kind === 'update' ? t('Updated') : t('Installed')}</Badge>}
                </Row>
              ))}
            </Section>
          )}

          {view.items.length === 0 && (
            <div className="flex flex-col items-center gap-3 py-16 text-center text-muted">
              <ArrowDownToLine className="size-8 opacity-40" aria-hidden />
              <p className="font-ui text-[13px]">{t('Mods you download or update show up here.')}</p>
            </div>
          )}
        </div>

        {/* Steam fetches the mods and lets no other app limit the speed: straight to its own setting. */}
        <footer className="border-t border-line px-5 py-3">
          <button
            type="button"
            className="cut-button -ml-2 flex items-center gap-2 px-2 py-1.5 font-ui text-[13px] text-muted outline-none transition-colors hover:bg-panel-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
            title={t("Opens Steam's download settings. The limit there counts for everything Steam downloads.")}
            onClick={() => void api.openSteamDownloadSettings()}
          >
            <Gauge className="size-4" aria-hidden />
            {t('Limit speed in Steam')}
          </button>
        </footer>
      </aside>
    </div>
  );
}

/**
 * A server whose mods are downloading: its name, whether GameHub joins after, and its overall progress
 * (the queue only lists mods). Click: shows the server in Browse.
 */
function ServerCard({ download, items, onShow }: { download: ServerDownload; items: DownloadQueueItem[]; onShow: () => void }) {
  const streamer = useStreamerMode();
  const ids = new Set(download.ids);
  const mine = items.filter((i) => ids.has(i.workshopId) && i.state !== 'skipped');
  const total = mine.reduce((s, i) => s + modSize(i.workshopId, i.bytesTotal), 0);
  const got = mine.reduce((s, i) => s + (i.state === 'done' ? modSize(i.workshopId, i.bytesTotal) : i.bytesDone), 0);
  const done = mine.filter((i) => i.state === 'done').length;
  const value = percent(got, total);
  return (
    <button
      type="button"
      onClick={onShow}
      title={t('Show details')}
      className="block w-full cut-box bg-panel-2 p-3 text-left transition-colors hover:bg-line"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium" title={streamer.name(download.name)}>
          <ServerName real={download.name} />
        </span>
        <Badge tone="accent">{download.join ? t('Joins after download…') : t('Downloading')}</Badge>
      </div>
      <ProgressBar value={value} className="mt-2 h-1.5" />
      <div className="mt-2 flex flex-wrap items-center gap-x-3 font-ui text-[11px] text-muted tabular-nums">
        <span className="text-ink">{value}%</span>
        <span>{t('{done} of {total}', { done, total: t('{n} mods', { n: mine.length }) })}</span>
        {total > 0 && <span>{`${formatBytes(got)} / ${formatBytes(total)}`}</span>}
      </div>
    </button>
  );
}

/** `server`: the server the mod is downloaded for, named in the "For join" badge's tooltip. */
function ItemTitle({ item, plain = false, server }: { item: DownloadQueueItem; plain?: boolean; server?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 flex-1 truncate text-sm font-medium" title={item.name ?? item.workshopId}>
        {item.name ?? <span className="text-muted">{t('Mod {id}', { id: item.workshopId })}</span>}
      </span>
      {!plain && item.priority && <Badge tone="accent" title={server}>{t('For join')}</Badge>}
      {!plain && item.kind === 'update' && <Badge tone="warn">{t('Update')}</Badge>}
    </div>
  );
}

/** `plain`: finished rows, whose status badge already says it all. */
function Row({ item, message, tone, plain, server, children }: { item: DownloadQueueItem; message?: string | null; tone?: 'bad'; plain?: boolean; server?: string; children?: ReactNode }) {
  return (
    <li className="flex items-center gap-2 border-t border-line/60 py-2.5 first:border-t-0">
      <div className="min-w-0 flex-1">
        <ItemTitle item={item} plain={plain} server={server} />
        {message && <p className={`mt-0.5 font-ui text-[11px] leading-snug ${tone === 'bad' ? 'text-bad' : 'text-muted'}`}>{t(message)}</p>}
      </div>
      {children}
    </li>
  );
}

function Section({ title, count, action, children }: { title: string; count: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-1 flex h-8 items-center justify-between">
        <h3 className="font-ui text-[11px] tracking-wider text-muted uppercase">
          {title} <span className="text-muted/60">{count}</span>
        </h3>
        {action}
      </div>
      <ul>{children}</ul>
    </section>
  );
}

/** Square icon button with a tooltip, like the toolbar of the server details. */
function IconButton({ title, onClick, children }: { title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className="flex size-8 shrink-0 items-center justify-center cut-button text-muted transition-colors hover:bg-panel-2 hover:text-ink"
    >
      {children}
    </button>
  );
}

export function ProgressBar({ value, className = '', glow = false }: { value: number; className?: string; glow?: boolean }) {
  return (
    <div className={`overflow-hidden rounded-full bg-line ${/\bh-/.test(className) ? '' : 'h-1.5'} ${className}`}>
      <div
        className={`relative h-full overflow-hidden rounded-full bg-accent transition-[width] duration-500 ${glow ? 'shadow-[0_0_8px_color-mix(in_srgb,var(--color-accent)_60%,transparent)]' : ''}`}
        style={{ width: `${value}%` }}
      >
        {glow && <div className="download-shimmer absolute inset-0" />}
      </div>
    </div>
  );
}
