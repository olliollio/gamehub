import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME_IDS } from '@gamehub/games';
import { OFFICIAL_COLORS } from '../src/shared/theme';
import { DEFAULT_ACCENT, accentVars, getAccent, getGameAccent, hexToOklch, parseAccent, setAccent, setTintSurfaces, showAccentOf, strongestChroma, toLinearSrgb } from '../src/renderer/src/lib/accent';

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
    expect(accentVars('gray')['--accent-dark']).toBe('oklch(0.787 0.0000 0.0)');
  });

  it('ignores broken stored values', () => {
    for (const bad of [null, '', 'red', '-5', '400', 'NaN']) expect(parseAccent(bad)).toBeNull();
  });

  it('official: every game in its brand colour, GameHub green while no game is picked', () => {
    setAccent(null, 'official');
    expect(attrs.get('data-recolor')).toBe(false);
    expect(style.get('--accent-hue')).toBe(String(DEFAULT_ACCENT));
    for (const id of GAME_IDS) {
      showAccentOf(id);
      expect(style.get('--accent-dark')).toBe(OFFICIAL_COLORS[id]);
    }
    setAccent('rust', 230);
    showAccentOf('rust');
    expect(style.get('--accent-hue')).toBe('230');
    showAccentOf('rust', true); // Settings → General shows the colour of the whole app
    expect(style.get('--accent-dark')).toBe(OFFICIAL_COLORS.rust);
  });

  it('red and orange accents leave "all good" to the status green', () => {
    for (const [accent, warm] of [[25, true], [60, true], [358, true], [DEFAULT_ACCENT, false], [345, false], ['gray', false]] as const) {
      setAccent(null, accent);
      expect(attrs.get('data-warm'), String(accent)).toBe(warm);
    }
  });

  it('text in a brand colour and lettering on it are readable in both modes', () => {
    const luminance = (rgb: number[]) => 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
    const of = (color: string) => {
      const { lightness, chroma, hue } = color.startsWith('#') ? hexToOklch(color) : (([l, c, h]) => ({ lightness: l!, chroma: c!, hue: h! }))(color.match(/[\d.]+/g)!.map(Number));
      return luminance(toLinearSrgb(lightness, chroma, hue));
    };
    const contrast = (a: string, b: string) => {
      const [dark, light] = [of(a), of(b)].sort((x, y) => x - y);
      return (light! + 0.05) / (dark! + 0.05);
    };
    for (const id of GAME_IDS) {
      const vars = accentVars('official', id);
      expect(contrast(vars['--accent-text-dark']!, 'oklch(0.246 0 0)'), id).toBeGreaterThan(4.5);
      expect(contrast(vars['--accent-text-light']!, 'oklch(0.972 0 0)'), id).toBeGreaterThan(4.3);
      expect(contrast(vars['--accent-ink-dark']!, vars['--accent-dark']!), id).toBeGreaterThan(4.5);
    }
  });

  it('styles.css starts with the same default colour', () => {
    const vars = accentVars(DEFAULT_ACCENT);
    for (const name of Object.keys(vars)) expect(css).toContain(`${name}: ${vars[name]};`);
  });

  it('every hue stays a real colour', () => {
    for (let hue = 0; hue < 360; hue += 5) for (const l of [0.787, 0.537]) expect(strongestChroma(l, hue)).toBeGreaterThan(0.08);
  });
});
