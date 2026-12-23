import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCENT_LIGHTNESS, DEFAULT_ACCENT, accentVars, getAccent, getGameAccent, parseAccent, setAccent, setTintSurfaces, showAccentOf, strongestChroma } from '../src/renderer/src/lib/accent';

const css = readFileSync(path.join(__dirname, '../src/renderer/src/styles.css'), 'utf8');
const style = new Map<string, string>();
const attrs = new Map<string, boolean>();
const store = new Map<string, string>();

beforeEach(() => {
  for (const m of [style, attrs, store]) m.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal('document', {
    documentElement: { style: { setProperty: (k: string, v: string) => void style.set(k, v) }, toggleAttribute: (k: string, on: boolean) => void attrs.set(k, on) },
  });
  showAccentOf(null);
});

describe('accent colour', () => {
  it('is GameHub green with tinted surfaces until something is picked', () => {
    expect(getAccent()).toBe(DEFAULT_ACCENT);
    expect(style.get('--accent-hue')).toBe(String(DEFAULT_ACCENT));
    expect(style.get('--tint')).toBe('1');
    expect(attrs.get('data-recolor')).toBe(false);
  });

  it('a game with its own colour keeps it, the others follow the general one', () => {
    setAccent('rust', 60);
    setAccent(null, 230);
    showAccentOf('rust');
    expect(style.get('--accent-hue')).toBe('60');
    showAccentOf('dayz');
    expect(style.get('--accent-hue')).toBe('230');
    expect(attrs.get('data-recolor')).toBe(true);
    showAccentOf('rust');
    setAccent('rust', null);
    expect(getGameAccent('rust')).toBeNull();
    expect(style.get('--accent-hue')).toBe('230');
  });

  it('red (hue 0) counts as a colour of its own', () => {
    setAccent('dayz', 0);
    showAccentOf('dayz');
    expect(getGameAccent('dayz')).toBe(0);
    expect(style.get('--accent-hue')).toBe('0');
  });

  it('tints surfaces only when wanted, and never with gray', () => {
    setTintSurfaces(false);
    expect(style.get('--tint')).toBe('0');
    setTintSurfaces(true);
    expect(style.get('--tint')).toBe('1');
    setAccent(null, 'gray');
    expect(style.get('--tint')).toBe('0');
    expect(accentVars('gray')['--accent-chroma-dark']).toBe('0');
  });

  it('ignores broken stored values', () => {
    for (const bad of [null, '', 'red', '-5', '400', 'NaN']) expect(parseAccent(bad)).toBeNull();
  });

  it('styles.css has the same lightness and default colour', () => {
    const vars = accentVars(DEFAULT_ACCENT);
    expect(css).toContain(`--color-accent: oklch(${ACCENT_LIGHTNESS.dark} var(--accent-chroma-dark)`);
    expect(css).toContain(`--color-accent: oklch(${ACCENT_LIGHTNESS.light} var(--accent-chroma-light)`);
    for (const name of Object.keys(vars)) expect(Number(css.match(new RegExp(`${name}: ([\\d.]+);`))?.[1])).toBeCloseTo(Number(vars[name]), 3);
  });

  it('every hue stays a real colour', () => {
    for (let hue = 0; hue < 360; hue += 5) for (const l of Object.values(ACCENT_LIGHTNESS)) expect(strongestChroma(l, hue)).toBeGreaterThan(0.08);
  });
});
