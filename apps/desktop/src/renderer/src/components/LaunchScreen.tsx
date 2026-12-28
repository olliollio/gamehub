import './LaunchScreen.css';
import { CircleX, Globe, type LucideIcon } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { GameId } from '../../../shared/ipc';
import { api, formatBytes } from '../lib/api';
import { t } from '../lib/i18n';
import {
  cancelPreparing,
  cancelStart,
  endLaunch,
  launchShare,
  minimiseLaunch,
  rememberLaunchMs,
  setLaunchPhase,
  usualLaunchMs,
  useLaunchState,
  type Launch,
} from '../lib/launch';
import { formatSpeed } from '../lib/mod-format';
import { launchTime, sizePair, usePreparing, type Preparing } from '../lib/preparing';
import { useServerDownloads, type ServerDownload } from '../lib/server-downloads';
import { useStreamerMode } from '../lib/streamer-mode';
import { ServerName } from './StreamerMode';
import { useDownloadQueue } from './DownloadManager';
import { CloseButton, useHold } from './ui';

/** Without a window after this long, the screen says it takes longer than usual. DayZ often needs 1–2 minutes. */
const slowAfterMs = (game: GameId) => (game === 'dayz' ? 180_000 : 120_000);
/** Once the game's window is there, the screen stays this long before it goes away by itself. */
const CLOSE_AFTER_RUNNING_MS = 5_000;
/** Cancel fires after being held this long. */
const CANCEL_HOLD_MS = 1200;

/**
 * Follows a game from its start to its window: its process appears within seconds, its window often much
 * later. The screen stays until that window is there.
 */
function useLaunchWatch(launch: Launch | null) {
  const watching = launch !== null && (launch.phase === 'starting' || launch.phase === 'slow');
  const game = launch?.game ?? 'dayz';
  const startedAt = launch?.startedAt ?? 0;
  useEffect(() => {
    if (!watching) return;
    let live = true;
    let sawGame = false;
    let goneChecks = 0;
    const timer = setInterval(async () => {
      const status = await api.getGameStatus(game).catch(() => null);
      if (!live || !status) return;
      if (status.window) {
        rememberLaunchMs(game, Date.now() - startedAt);
        void api.focusGame(game).catch(() => undefined);
        return setLaunchPhase('running');
      }
      if (status.running) {
        sawGame = true;
        goneChecks = 0;
      } else if (sawGame && ++goneChecks >= 3) {
        // Several checks in a row without the game: it ended before its window opened (not an anti-cheat hand-over).
        return setLaunchPhase('exited');
      }
      if (Date.now() - startedAt > slowAfterMs(game)) setLaunchPhase('slow');
    }, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [watching, game, startedAt]);

  const running = launch?.phase === 'running';
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(endLaunch, CLOSE_AFTER_RUNNING_MS);
    return () => clearTimeout(timer);
  }, [running]);
}

/** In and out: into its button in the top bar and back when shrunk (`custom`), else a plain fade. */
const SCREEN: Variants = {
  hidden: (corner: boolean) => (corner ? { opacity: 0, scale: 0.06 } : { opacity: 0, scale: 1 }),
  shown: { opacity: 1, scale: 1 },
};

/**
 * Full-window screen from "Join" to the game's window (Olli, 2026-12-22): "Preparing launch" while the
 * server's mods download, then, in the same picture, "Game is starting". One design for all games.
 * "Keep browsing" shrinks it into a button in the top bar (LaunchPill) until shortly before the game starts.
 */
export function LaunchScreen() {
  const { launch, minimised } = useLaunchState();
  const waiting = useServerDownloads().find((d) => d.join);
  useLaunchWatch(launch);
  const reduce = useReducedMotion();
  const shown = launch !== null || (waiting !== undefined && waiting.address !== minimised);
  /** It was shrunk before, so it comes back out of its button. */
  const wasSmall = useRef(false);
  const corner = !reduce && (minimised !== null || wasSmall.current);
  useEffect(() => {
    wasSmall.current = minimised !== null;
  }, [minimised]);
  return (
    <AnimatePresence custom={corner}>
      {shown && (
        <motion.div key="launch" className="fixed inset-0 z-50" style={{ transformOrigin: '88% 7%' }} custom={corner} variants={SCREEN} initial="hidden" animate="shown" exit="hidden" transition={{ duration: corner ? 0.45 : 0.25, ease: [0.5, 0, 0.2, 1] }}>
          <Stage launch={launch} download={waiting} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Stage({ launch, download }: { launch: Launch | null; download: ServerDownload | undefined }) {
  const [view] = useDownloadQueue();
  const now = usePreparing(launch ? undefined : download, view);
  // The ring fades out with its last values once the game starts.
  const last = useRef<Preparing | null>(null);
  if (now) last.current = now;
  const preparing = now ?? last.current;

  const [cancelling, setCancelling] = useState(false);
  const starting = launch !== null;
  const phase = launch?.phase;
  const streamer = useStreamerMode();
  const name = launch?.name ?? download?.name ?? '';
  const address = download?.address;
  const title = !starting ? t('Preparing launch') : phase === 'exited' ? t('Game closed') : t('Game is starting');
  /** Nothing to cancel any more, or a wait that may never end: a plain way out. */
  const closable = phase === 'slow' || phase === 'exited' || phase === 'running';

  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (closable) endLaunch();
      else if (!starting && address) minimiseLaunch(address);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closable, starting, address]);

  async function cancel() {
    setCancelling(true);
    if (starting) await cancelStart();
    else if (address) await cancelPreparing(address);
    setCancelling(false);
  }

  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} data-starting={starting || undefined} className="launch grunge absolute inset-0 overflow-hidden outline-none">
      {closable && <CloseButton onClick={endLaunch} title={t('Close (Esc)')} size="lg" className="absolute top-4 right-4" />}

      <div className="launch-block">
        <h1 className="launch-title">{title}</h1>
        <div className="launch-name truncate" title={streamer.name(name)}>
          <ServerName real={name} />
        </div>
        <div className="launch-track">{starting ? <StartBar launch={launch} /> : <div key={preparing?.current?.name} className="transition-[width] duration-700 ease-linear" style={{ width: `${currentShare(preparing) * 100}%` }} />}</div>
        <div className="launch-label">{starting ? <StartLabel launch={launch} /> : <PreparingLabel preparing={now} />}</div>
        <div className="launch-buttons">
          {phase === 'exited' ? (
            <button type="button" className="launch-button cut-box" onClick={endLaunch}>
              <ButtonFace label={t('Close')} icon={CircleX} />
            </button>
          ) : (
            phase !== 'running' && <HoldToCancel disabled={cancelling} onCancel={() => void cancel()} />
          )}
          {!starting && address && (
            <button type="button" className="launch-button cut-box" onClick={() => minimiseLaunch(address)}>
              <ButtonFace label={t('Keep browsing')} icon={Globe} />
            </button>
          )}
        </div>
      </div>

      {preparing && (
        <div className="launch-ring" aria-hidden={starting}>
          <Ring share={preparing.share} />
          <div className="absolute inset-0 flex flex-col items-center justify-center whitespace-nowrap">
            <div className="launch-ring-time">{preparing.seconds !== null ? launchTime(preparing.seconds) : `${Math.floor(preparing.share * 100)}%`}</div>
            <div className="launch-ring-size">
              {formatBytes(preparing.bytesLeft)}
              {preparing.speed > 0 && ` @ ${formatSpeed(preparing.speed)}`}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const currentShare = (p: Preparing | null) => (p?.current && p.current.total > 0 ? Math.min(1, p.current.done / p.current.total) : 0);

/** Below the bar while mods download: what happens, and how far the current mod is (its name as tooltip). */
function PreparingLabel({ preparing }: { preparing: Preparing | null }) {
  const streamer = useStreamerMode();
  if (!preparing) return null;
  if (!preparing.steamReady) return <span className="text-warn">{t('Steam is not running. Downloads start once Steam is open.')}</span>;
  if (preparing.failed > 0) return <span className="text-warn">{t('Downloads: {n} failed', { n: preparing.failed })}</span>;
  const { current } = preparing;
  return (
    <span className="flex justify-between gap-5" title={streamer.on ? undefined : (current?.name ?? undefined)}>
      <span className="truncate">{current ? t('Installing mods…') : t('Waiting for Steam…')}</span>
      {current && current.total > 0 && <span className="shrink-0">{t('{done} of {total}', sizePair(current.done, current.total))}</span>}
    </span>
  );
}

/** Below the bar while the game starts: only when there is something to know or to do. */
function StartLabel({ launch }: { launch: Launch }) {
  if (launch.phase === 'exited') return t('The game ended before its window opened. Try joining again.');
  if (launch.phase === 'slow') return t('This takes longer than usual. If no game window appears, check the taskbar or try again.');
  return launch.hint ? t(launch.hint) : null;
}

/** Steam does not report how far a game's start is: the bar follows how long this game took last time on this PC. */
function StartBar({ launch }: { launch: Launch }) {
  const [now, setNow] = useState(Date.now);
  const moving = launch.phase !== 'running' && launch.phase !== 'exited';
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [moving]);
  const [usual] = useState(() => usualLaunchMs(launch.game));
  const share = launch.phase === 'running' ? 1 : launchShare(now - launch.startedAt, usual);
  return <div className="transition-[width] duration-500 ease-linear" style={{ width: `${share * 100}%`, opacity: launch.phase === 'exited' ? 0.4 : 1 }} />;
}

/** Text on the left, icon on the right (Olli's design, 2026-12-23). */
function ButtonFace({ label, icon: Icon }: { label: string; icon: LucideIcon }) {
  return (
    <span className="launch-button-face">
      {label}
      <Icon aria-hidden />
    </span>
  );
}

/** Cancel, held so a stray click never throws away a long download: the light green fills it from the left. */
function HoldToCancel({ onCancel, disabled }: { onCancel: () => void; disabled: boolean }) {
  const { holding, handlers } = useHold(onCancel, CANCEL_HOLD_MS, disabled);
  return (
    <button type="button" className="launch-button cut-box touch-none select-none" title={t('Hold to cancel')} disabled={disabled} {...handlers}>
      <span aria-hidden className="absolute inset-y-0 left-0 bg-launch ease-linear" style={{ width: holding || disabled ? '100%' : '0%', transition: `width ${holding ? CANCEL_HOLD_MS : 150}ms` }} />
      <ButtonFace label={disabled ? t('Cancelling…') : t('Cancel')} icon={CircleX} />
    </button>
  );
}

const R = 142;
const ROUND = 2 * Math.PI * R;

/** Overall progress of all mods. */
function Ring({ share }: { share: number }) {
  return (
    <svg aria-hidden viewBox="0 0 302 302" className="absolute inset-0 size-full overflow-visible">
      <circle cx="151" cy="151" r={R + 1.5} fill="none" stroke="var(--color-launch-track)" strokeWidth="13" />
      {share > 0 && (
        <circle className="launch-ring-arc" cx="151" cy="151" r={R} fill="none" stroke="var(--color-launch)" strokeWidth="18" strokeLinecap="round" strokeDasharray={ROUND} strokeDashoffset={ROUND * (1 - Math.min(1, share))} transform="rotate(-90 151 151)" />
      )}
    </svg>
  );
}
