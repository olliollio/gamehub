import { useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { motion } from 'motion/react';
import { Check, Trash2, X } from 'lucide-react';
import { t } from '../lib/i18n';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const variants: Record<Variant, string> = {
  primary: 'bg-accent text-accent-ink hover:brightness-110 font-semibold',
  secondary: 'bg-panel-2 text-ink hover:bg-line',
  ghost: 'text-muted hover:text-ink hover:bg-panel-2',
  danger: 'bg-bad text-bad-ink hover:brightness-110',
};

export function Button({ variant = 'secondary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 cut-button px-3.5 py-2 font-ui text-[13px] transition disabled:cursor-not-allowed disabled:opacity-40 ${variants[variant]} ${className}`}
      {...props}
    />
  );
}

export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full cut-button border border-line bg-field px-3 py-2 text-sm text-ink outline-none placeholder:text-muted/60 focus:border-accent ${className}`}
      {...props}
    />
  );
}

export function Card({ children, className = '', ref }: { children: ReactNode; className?: string; ref?: Ref<HTMLElement> }) {
  return <section ref={ref} className={`on-panel cut-box border border-box-line bg-panel ${className}`}>{children}</section>;
}

type Tone = 'good' | 'warn' | 'bad' | 'muted' | 'accent';
const tones: Record<Tone, string> = {
  good: 'text-good border-good/40 bg-good/10',
  warn: 'text-warn border-warn/40 bg-warn/10',
  bad: 'text-bad border-bad/40 bg-bad/10',
  muted: 'text-muted border-line bg-panel-2',
  accent: 'text-accent border-accent/40 bg-accent/10',
};
const badgeTones: Record<Tone, string> = {
  good: 'text-good bg-good/15',
  warn: 'text-warn bg-warn/15',
  bad: 'text-bad bg-bad/15',
  muted: 'text-muted bg-panel-2',
  accent: 'text-accent bg-accent/15',
};

export function Badge({ tone = 'muted', title, children }: { tone?: Tone; title?: string; children: ReactNode }) {
  // Test: pills without a frame; the tone's fill carries the colour (border-box-line is transparent).
  return (
    <span title={title} className={`inline-flex items-center rounded border border-box-line px-1.5 py-0.5 font-ui text-[11px] whitespace-nowrap ${badgeTones[tone]}`}>
      {children}
    </span>
  );
}

export function Notice({ tone = 'warn', children }: { tone?: Tone; children: ReactNode }) {
  return <div className={`cut-button border px-3 py-2 font-ui text-[13px] ${tones[tone]}`}>{children}</div>;
}

export function Spinner() {
  return <span className="inline-block size-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" />;
}

const THUMB_SPRING = { type: 'spring', stiffness: 700, damping: 40 } as const;

/**
 * On/off switch with its label in front. The knob springs across and stretches a little while
 * pressed. Colours are the --color-toggle-* theme tokens.
 */
/** The sliding switch itself (track + thumb); used by Toggle and SwitchRow. */
function SwitchTrack({ checked }: { checked: boolean }) {
  return (
    <span
      className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${checked ? 'justify-end bg-toggle-track-on' : 'justify-start bg-toggle-track'}`}
      aria-hidden
    >
      <motion.span
        layout="position"
        transition={THUMB_SPRING}
        className={`block h-4 w-4 rounded-full transition-[width,background-color] duration-150 group-active:w-5 ${checked ? 'bg-toggle-thumb-on' : 'bg-toggle-thumb'}`}
      />
    </span>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`group flex items-center gap-2.5 rounded-md py-1 font-ui text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${checked ? 'text-ink' : 'text-muted hover:text-ink'}`}
    >
      <SwitchTrack checked={checked} />
      {label}
    </button>
  );
}

/** An on/off option with an explanation underneath; the switch sits on the right. */
export function SwitchRow({ label, hint, checked, onChange, title }: { label: string; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void; title?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      title={title}
      onClick={() => onChange(!checked)}
      className="group flex w-full items-start gap-4 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-ink">{label}</span>
        {hint && <span className="mt-0.5 block font-ui text-[11px] leading-snug text-muted">{hint}</span>}
      </span>
      <span className="mt-0.5">
        <SwitchTrack checked={checked} />
      </span>
    </button>
  );
}

/** Square checkbox in the theme's colours, for picking several items (e.g. mods to update). */
export function Checkbox({ checked, onChange, label, className = '' }: { checked: boolean; onChange: (v: boolean) => void; label: string; className?: string }) {
  return (
    <label className={`relative inline-flex size-4 shrink-0 cursor-pointer align-middle ${className}`} title={label}>
      <input type="checkbox" className="peer absolute inset-0 cursor-pointer opacity-0" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span
        className={`pointer-events-none flex size-4 items-center justify-center rounded border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent/60 ${
          checked ? 'border-accent bg-accent text-accent-ink' : 'border-muted/50 bg-field peer-hover:border-muted'
        }`}
        aria-hidden
      >
        {checked && <Check className="size-3" strokeWidth={3} />}
      </span>
    </label>
  );
}

/**
 * Quick filter chip: one click switches a filter on or off. On, it takes the accent colour and
 * shows a tick. Colours are the --color-chip-* theme tokens.
 */
export function Chip({ label, checked, onChange, title }: { label: string; checked: boolean; onChange: (v: boolean) => void; title?: string }) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      title={title}
      onClick={() => onChange(!checked)}
      className={`inline-flex items-center gap-1.5 rounded-chip px-3 py-1.5 font-ui text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
        checked ? 'bg-chip-on text-chip-text-on' : 'bg-chip text-chip-text hover:bg-chip-hover hover:text-ink'
      }`}
    >
      {checked && <Check className="-ml-0.5 size-3.5" strokeWidth={2.5} aria-hidden />}
      {label}
    </button>
  );
}

/** Filled favourites star, the same in the server list and the server details. */
export function StarIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z" />
    </svg>
  );
}

const CLOSE_SIZES = { sm: 'size-7', md: 'size-8', lg: 'size-10' } as const;

/** The X that closes a panel, dialog or overlay. Same look everywhere: a visible button, accent when pointed at. */
export function CloseButton({
  onClick,
  title = t('Close'),
  size = 'md',
  className = '',
}: {
  onClick: () => void;
  title?: string;
  size?: keyof typeof CLOSE_SIZES;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={`flex shrink-0 items-center justify-center cut-button bg-close text-close-text transition-colors hover:bg-close-hover hover:text-close-text-hover focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:outline-none ${CLOSE_SIZES[size]} ${className}`}
    >
      <X className={size === 'lg' ? 'size-5' : 'size-4'} aria-hidden />
    </button>
  );
}

const HOLD_MS = 900;

/**
 * Trash button that only fires after being held down (mouse, touch, or Space/Enter), so a mod is
 * never deleted by a stray click. While held, a red fill runs through the button; letting go early
 * cancels.
 */
/** Press-and-hold: fires onConfirm after `ms`, letting go early cancels. Mouse, touch, Space or Enter. */
export function useHold(onConfirm: () => void, ms: number, disabled = false) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function start() {
    if (timer.current !== undefined || disabled) return;
    setHolding(true);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      setHolding(false);
      onConfirm();
    }, ms);
  }

  function stop() {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setHolding(false);
  }

  const isHoldKey = (e: KeyboardEvent) => e.key === ' ' || e.key === 'Enter';
  const handlers = {
    onPointerDown: (e: { button: number }) => e.button === 0 && start(),
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onKeyDown: (e: KeyboardEvent) => {
      if (!isHoldKey(e)) return;
      e.preventDefault();
      if (!e.repeat) start();
    },
    onKeyUp: (e: KeyboardEvent) => isHoldKey(e) && stop(),
    onBlur: stop,
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
  };
  return { holding, handlers };
}

export function HoldToDeleteButton({ onConfirm, title, label }: { onConfirm: () => void; title: string; label: string }) {
  const { holding, handlers } = useHold(onConfirm, HOLD_MS);

  return (
    <button
      type="button"
      title={title}
      aria-label={label}
      {...handlers}
      className={`relative flex size-8 shrink-0 touch-none items-center justify-center overflow-hidden cut-button bg-panel-2 transition-colors select-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:outline-none ${
        holding ? 'text-bad' : 'text-muted hover:text-bad'
      }`}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 bg-bad/30 ease-linear"
        style={{ width: holding ? '100%' : '0%', transition: `width ${holding ? HOLD_MS : 150}ms` }}
      />
      <Trash2 className={`relative size-4 transition-transform ${holding ? 'scale-90' : ''}`} aria-hidden />
    </button>
  );
}

/**
 * A red button for big removals that fires only after being held (like the trash button): the red
 * fills the button from the left while it is held, letting go early cancels.
 */
export function HoldToConfirmButton({
  onConfirm,
  disabled = false,
  title,
  children,
  ms = 1500,
}: {
  onConfirm: () => void;
  disabled?: boolean;
  title?: string;
  children: ReactNode;
  ms?: number;
}) {
  const { holding, handlers } = useHold(onConfirm, ms, disabled);
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      {...handlers}
      className="relative inline-flex touch-none items-center justify-center gap-2 overflow-hidden cut-button bg-bad/25 px-3.5 py-2 font-ui text-[13px] text-ink transition select-none hover:bg-bad/35 focus-visible:ring-2 focus-visible:ring-bad/60 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 bg-bad ease-linear"
        style={{ width: holding ? '100%' : '0%', transition: `width ${holding ? ms : 150}ms` }}
      />
      <span className={`relative transition-colors ${holding ? 'text-bad-ink' : ''}`}>{children}</span>
    </button>
  );
}
