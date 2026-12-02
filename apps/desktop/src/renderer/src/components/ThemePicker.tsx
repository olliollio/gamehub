import { useState } from 'react';
import { Check } from 'lucide-react';
import { getThemeMode, setThemeMode, themeChosen, type ThemeMode } from '../lib/theme';
import { Button } from './ui';

/**
 * Colours of the small previews only. The real colours live in styles.css; these just sketch
 * how each mode looks, so they can be shown side by side whatever mode is active.
 */
const SKETCH = {
  dark: { bg: '#0e0f0d', panel: '#1f221b', line: '#2c3026', ink: '#e7e5dc', accent: '#b5c45a' },
  light: { bg: '#e9e8e0', panel: '#f7f6f0', line: '#d6d5ca', ink: '#1c1e18', accent: '#5c7a12' },
} as const;

const OPTIONS: Array<{ id: ThemeMode; label: string; hint: string }> = [
  { id: 'dark', label: 'Dark', hint: 'Default' },
  { id: 'light', label: 'Light', hint: 'Bright surfaces' },
  { id: 'system', label: 'System', hint: 'Follows Windows' },
];

/** Dark / Light / System as three cards with a small preview. Picking one applies it at once. */
export function ThemePicker({ onPick }: { onPick?: (mode: ThemeMode) => void }) {
  const [mode, setMode] = useState(getThemeMode);
  return (
    <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-3">
      {OPTIONS.map((o) => {
        const on = mode === o.id;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => {
              setThemeMode(o.id);
              setMode(o.id);
              onPick?.(o.id);
            }}
            className={`rounded-box p-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:outline-none ${
              on ? 'bg-chip-on' : 'bg-panel-2 hover:bg-line'
            }`}
          >
            <Sketch mode={o.id} />
            <div className="mt-2 flex items-center gap-1.5 px-1">
              <span className={`text-sm ${on ? 'text-chip-text-on' : 'text-ink'}`}>{o.label}</span>
              {on && <Check className="size-3.5 text-chip-text-on" strokeWidth={2.5} aria-hidden />}
            </div>
            <div className="px-1 font-ui text-[11px] text-muted">{o.hint}</div>
          </button>
        );
      })}
    </div>
  );
}

/** A tiny window: sidebar, search bar and two list rows. "System" shows dark and light split diagonally. */
function Sketch({ mode }: { mode: ThemeMode }) {
  if (mode === 'system') {
    return (
      <div className="relative aspect-[16/10] overflow-hidden rounded-md">
        <div className="absolute inset-0">
          <Window c={SKETCH.light} />
        </div>
        <div className="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">
          <Window c={SKETCH.dark} />
        </div>
      </div>
    );
  }
  return (
    <div className="aspect-[16/10] overflow-hidden rounded-md">
      <Window c={SKETCH[mode]} />
    </div>
  );
}

function Window({ c }: { c: (typeof SKETCH)['dark' | 'light'] }) {
  return (
    <div className="flex h-full" style={{ background: c.bg }} aria-hidden>
      <div className="w-1/4 space-y-1 p-1.5" style={{ background: c.panel }}>
        <div className="h-1 w-3/4 rounded-full" style={{ background: c.accent }} />
        <div className="h-1 w-1/2 rounded-full" style={{ background: c.line }} />
        <div className="h-1 w-2/3 rounded-full" style={{ background: c.line }} />
      </div>
      <div className="flex-1 space-y-1.5 p-1.5">
        <div className="h-2 rounded-sm" style={{ background: c.panel, boxShadow: `inset 0 0 0 1px ${c.line}` }} />
        <div className="space-y-1 rounded-sm p-1" style={{ background: c.panel }}>
          <div className="h-1 w-4/5 rounded-full" style={{ background: c.ink, opacity: 0.8 }} />
          <div className="h-1 w-3/5 rounded-full" style={{ background: c.ink, opacity: 0.35 }} />
          <div className="h-1 w-2/3 rounded-full" style={{ background: c.ink, opacity: 0.8 }} />
          <div className="ml-auto h-1.5 w-1/4 rounded-sm" style={{ background: c.accent }} />
        </div>
      </div>
    </div>
  );
}

/** First start: asks once for the look. Settings → Theme changes it later. */
export function ThemeWelcome() {
  const [open, setOpen] = useState(() => !themeChosen());
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/50 p-5">
      <div role="dialog" aria-modal="true" aria-label="Choose your look" className="w-[520px] max-w-full rounded-box bg-panel p-6 shadow-2xl">
        <h2 className="font-display text-xl font-semibold">Welcome to GameHub</h2>
        <p className="mt-1 text-sm text-muted">Pick your look. You can change it any time in Settings → Theme.</p>
        <div className="mt-5">
          <ThemePicker />
        </div>
        <div className="mt-6 flex justify-end">
          <Button
            variant="primary"
            onClick={() => {
              setThemeMode(getThemeMode()); // also remembers that the question was answered
              setOpen(false);
            }}
          >
            Continue
          </Button>
        </div>
      </div>
    </div>
  );
}
