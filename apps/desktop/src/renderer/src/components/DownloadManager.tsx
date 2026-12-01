import { ArrowDownToLine } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DownloadQueueAction, DownloadQueueItem, DownloadQueueView } from '../../../shared/ipc';
import { api, formatBytes } from '../lib/api';
import { OPEN_DOWNLOADS_EVENT, formatEta, formatSpeed, modSize, percent } from '../lib/mod-format';
import { Badge, Button } from './ui';

const POLL_BUSY_MS = 1000;
const POLL_IDLE_MS = 4000;

/** Polls the download queue; faster while something is running. */
export function useDownloadQueue(): [DownloadQueueView | null, (action: DownloadQueueAction, id?: string) => Promise<void>] {
  const [view, setView] = useState<DownloadQueueView | null>(null);
  const busy = !!view && view.active + view.queued > 0;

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

/** Sidebar entry: shows what is downloading and opens the manager. */
export function DownloadDock() {
  const [view, act] = useDownloadQueue();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_DOWNLOADS_EVENT, show);
    return () => window.removeEventListener(OPEN_DOWNLOADS_EVENT, show);
  }, []);

  const items = view?.items ?? [];
  const open_ = items.filter((i) => i.state === 'queued' || i.state === 'downloading');
  const done = items.filter((i) => i.state === 'done').length;
  const batch = useBatch(items);
  // The item Steam is fetching now: bytes coming in, else the first one handed to Steam.
  const current = open_.find((i) => i.state === 'downloading' && i.bytesDone > 0) ?? open_.find((i) => i.state === 'downloading') ?? open_[0];
  const overall = percent(batch.got, batch.total);
  const speed = view?.speed ?? 0;
  const left = Math.max(batch.total - batch.got, view?.bytesRemaining ?? 0);
  const eta = speed > 0 && left > 0 ? left / speed : null;

  return (
    <>
      {items.length > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={
            open_.length > 0
              ? 'group mb-3 w-full rounded-box bg-accent/10 p-3 text-left shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_35%,transparent)] transition-colors hover:bg-accent/15'
              : 'mb-3 w-full rounded-box border border-box-line bg-panel-2 px-3 py-2 text-left text-xs hover:bg-line'
          }
          title="Open the download manager"
        >
          {open_.length > 0 ? (
            <>
              <div className="flex items-center gap-1.5 font-mono text-[10px] tracking-wider text-accent uppercase">
                <ArrowDownToLine className="size-3.5" strokeWidth={2.25} />
                <span className="flex-1">Downloading</span>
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
                      {current.name ?? `Mod ${current.workshopId}`}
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
                  {[left > 0 && `${formatBytes(left)} left`, eta !== null && `~${formatEta(eta)}`].filter(Boolean).join(' · ')}
                </div>
              )}
            </>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="text-ink">Downloads</span>
              {view && view.failed > 0 ? <Badge tone="bad">{view.failed} failed</Badge> : <Badge tone="good">{done} done</Badge>}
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-scrim/40" onClick={onClose}>
      <aside className="flex h-full w-[440px] max-w-full flex-col border-l border-line bg-panel shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Downloads">
        <header className="flex items-start gap-3 border-b border-line p-5">
          <div className="flex-1">
            <h2 className="text-lg font-semibold">Downloads</h2>
            <p className="text-sm text-muted">
              {active.length + waiting.length > 0
                ? [`${active.length + waiting.length} in progress`, view.bytesRemaining > 0 && `${formatBytes(view.bytesRemaining)} left`, view.speed > 0 && formatSpeed(view.speed)]
                    .filter(Boolean)
                    .join(' · ')
                : 'Nothing is downloading right now.'}
            </p>
          </div>
          <Button variant="ghost" onClick={onClose} aria-label="Close downloads">
            Close
          </Button>
        </header>

        {!view.steamReady && (
          <p className="border-b border-line bg-warn/10 px-5 py-2 text-sm text-warn">Steam is not running. Downloads start once Steam is open.</p>
        )}

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {active.map((item) => (
            <div key={item.workshopId} className="rounded-md border border-accent/40 bg-accent/5 p-3">
              <ItemTitle item={item} />
              <ProgressBar value={percent(item.bytesDone, item.bytesTotal)} className="mt-2" />
              <div className="mt-2 flex items-center gap-3 text-xs text-muted">
                <span>
                  {item.bytesTotal > 0 ? `${item.bytesDone > 0 ? formatBytes(item.bytesDone) : '0 MB'} / ${formatBytes(item.bytesTotal)}` : 'Waiting for Steam…'}
                </span>
                {item.speed > 0 && <span>{formatSpeed(item.speed)}</span>}
                {item.etaSeconds !== null && <span>{formatEta(item.etaSeconds)} left</span>}
                <div className="flex-1" />
                <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => act('skip', item.workshopId)}>
                  Skip
                </Button>
              </div>
            </div>
          ))}

          {waiting.length > 0 && (
            <Section title={`Waiting (${waiting.length})`} action={<SmallButton onClick={() => act('clearQueue')}>Clear queue</SmallButton>}>
              {waiting.map((item, index) => (
                <Row key={item.workshopId} item={item}>
                  {index > 0 && !item.priority && <SmallButton onClick={() => act('prioritize', item.workshopId)}>Move up</SmallButton>}
                  <SmallButton onClick={() => act('remove', item.workshopId)}>Remove</SmallButton>
                </Row>
              ))}
            </Section>
          )}

          {failed.length > 0 && (
            <Section title={`Failed (${failed.length})`} action={failed.length > 1 ? <SmallButton onClick={() => act('retryFailed')}>Retry all</SmallButton> : null}>
              {failed.map((item) => (
                <Row key={item.workshopId} item={item} message={item.message}>
                  <SmallButton onClick={() => act('retry', item.workshopId)}>Retry</SmallButton>
                  <SmallButton onClick={() => act('remove', item.workshopId)}>Remove</SmallButton>
                </Row>
              ))}
            </Section>
          )}

          {finished.length > 0 && (
            <Section title={`Finished (${finished.length})`} action={<SmallButton onClick={() => act('clearFinished')}>Clear</SmallButton>}>
              {finished.map((item) => (
                <Row key={item.workshopId} item={item} message={item.message}>
                  {item.state === 'skipped' ? <Badge>Skipped</Badge> : <Badge tone="good">{item.kind === 'update' ? 'Updated' : 'Installed'}</Badge>}
                </Row>
              ))}
            </Section>
          )}

          {view.items.length === 0 && <p className="text-sm text-muted">Mods you download or update show up here.</p>}
        </div>
      </aside>
    </div>
  );
}

function ItemTitle({ item }: { item: DownloadQueueItem }) {
  return (
    <div className="flex items-center gap-2">
      <span className="min-w-0 flex-1 truncate text-sm font-medium" title={item.name ?? item.workshopId}>
        {item.name ?? <span className="text-muted">Mod {item.workshopId}</span>}
      </span>
      {item.priority && <Badge tone="accent">For join</Badge>}
      {item.kind === 'update' && <Badge tone="warn">Update</Badge>}
    </div>
  );
}

function Row({ item, message, children }: { item: DownloadQueueItem; message?: string | null; children?: ReactNode }) {
  return (
    <li className="flex items-center gap-2 border-t border-line/60 py-2 first:border-t-0">
      <div className="min-w-0 flex-1">
        <ItemTitle item={item} />
        {message && <p className="mt-0.5 text-xs text-muted">{message}</p>}
      </div>
      {children}
    </li>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-1 flex items-center justify-between">
        <h3 className="text-xs uppercase tracking-wide text-muted">{title}</h3>
        {action}
      </div>
      <ul>{children}</ul>
    </section>
  );
}

function SmallButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <Button variant="ghost" className="px-2 py-1 text-xs" onClick={onClick}>
      {children}
    </Button>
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
