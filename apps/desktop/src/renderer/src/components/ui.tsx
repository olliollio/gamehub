import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';
import { motion } from 'motion/react';
import { Check } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const variants: Record<Variant, string> = {
  primary: 'bg-accent text-accent-ink hover:brightness-110 font-semibold',
  secondary: 'bg-panel-2 text-ink border border-line hover:border-muted',
  ghost: 'text-muted hover:text-ink hover:bg-panel-2',
  danger: 'bg-bad text-bad-ink hover:brightness-110',
};

export function Button({ variant = 'secondary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 font-ui text-[13px] transition disabled:cursor-not-allowed disabled:opacity-40 ${variants[variant]} ${className}`}
      {...props}
    />
  );
}

export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full rounded-md border border-line bg-field px-3 py-2 text-sm text-ink outline-none placeholder:text-muted/60 focus:border-accent ${className}`}
      {...props}
    />
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-box border border-box-line bg-panel ${className}`}>{children}</section>;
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

export function Badge({ tone = 'muted', children }: { tone?: Tone; children: ReactNode }) {
  // Test: pills without a frame; the tone's fill carries the colour (border-box-line is transparent).
  return <span className={`inline-flex items-center rounded border border-box-line px-1.5 py-0.5 font-ui text-[11px] whitespace-nowrap ${badgeTones[tone]}`}>{children}</span>;
}

export function Notice({ tone = 'warn', children }: { tone?: Tone; children: ReactNode }) {
  return <div className={`rounded-md border px-3 py-2 font-ui text-[13px] ${tones[tone]}`}>{children}</div>;
}

export function Spinner() {
  return <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />;
}

const THUMB_SPRING = { type: 'spring', stiffness: 700, damping: 40 } as const;

/**
 * On/off switch with its label in front. The knob springs across and stretches a little while
 * pressed. Colours are the --color-toggle-* theme tokens.
 */
export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`group flex items-center gap-2.5 rounded-md py-1 font-ui text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${checked ? 'text-ink' : 'text-muted hover:text-ink'}`}
    >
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
      {label}
    </button>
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
        checked ? 'bg-chip-on text-chip-text-on' : 'bg-chip text-chip-text hover:text-ink'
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
