import { CircleAlert, CircleArrowUp, CircleCheck, CircleDashed, CircleMinus, CircleQuestionMark, CircleX, Clock } from 'lucide-react';

/**
 * A mod's state as one small icon in a circle; the words are the tooltip (Olli, 2026-12-03).
 * ✓ green = ready, ✕ red = missing, ↑ orange = update, a ring while it downloads.
 */
export type StatusKind = 'ok' | 'missing' | 'update' | 'failed' | 'queued' | 'downloading' | 'removed' | 'unsubscribed' | 'unknown';

const ICON = 'size-[18px]';

export function StatusIcon({ kind, label, percent = null }: { kind: StatusKind; label: string; percent?: number | null }) {
  const icon =
    kind === 'ok' ? (
      <CircleCheck className={`${ICON} text-good`} aria-hidden />
    ) : kind === 'missing' ? (
      <CircleX className={`${ICON} text-bad`} aria-hidden />
    ) : kind === 'update' ? (
      <CircleArrowUp className={`${ICON} text-warn`} aria-hidden />
    ) : kind === 'failed' ? (
      <CircleAlert className={`${ICON} text-bad`} aria-hidden />
    ) : kind === 'queued' ? (
      <Clock className={`${ICON} text-accent`} aria-hidden />
    ) : kind === 'downloading' ? (
      <ProgressRing percent={percent} />
    ) : kind === 'removed' ? (
      <CircleMinus className={`${ICON} text-muted`} aria-hidden />
    ) : kind === 'unsubscribed' ? (
      <CircleDashed className={`${ICON} text-muted`} aria-hidden />
    ) : (
      <CircleQuestionMark className={`${ICON} text-muted`} aria-hidden />
    );
  return (
    <span className="inline-flex align-middle" title={label} role="img" aria-label={label}>
      {icon}
    </span>
  );
}

export function ProgressRing({ percent }: { percent: number | null }) {
  const r = 7.25;
  const length = 2 * Math.PI * r;
  const known = percent !== null;
  return (
    <svg viewBox="0 0 18 18" className={`size-[18px] -rotate-90 text-accent ${known ? '' : 'animate-spin'}`} aria-hidden>
      <circle cx="9" cy="9" r={r} fill="none" stroke="currentColor" strokeOpacity={0.25} strokeWidth="1.75" />
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeDasharray={length}
        strokeDashoffset={length * (1 - (known ? Math.max(percent, 3) : 25) / 100)}
        className="transition-[stroke-dashoffset] duration-500"
      />
    </svg>
  );
}
