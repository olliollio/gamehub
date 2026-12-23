import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCENT, toLinearSrgb } from '../src/renderer/src/lib/accent';
import { WINDOW_BACKGROUND } from '../src/shared/theme';

const css = readFileSync(path.join(__dirname, '../src/renderer/src/styles.css'), 'utf8');

describe('theme', () => {
  it('window background matches the --color-bg token', () => {
    const [, lightness, chroma, offset] = css.match(/--color-bg: oklch\(([\d.]+) calc\(([\d.]+) \* var\(--tint\)\) calc\(var\(--accent-hue\) \+ (\d+)\)\)/)!.map(Number);
    const rgb = toLinearSrgb(lightness!, chroma!, DEFAULT_ACCENT + offset!).map((c) => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)));
    expect(`#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`).toBe(WINDOW_BACKGROUND);
    const conf = JSON.parse(readFileSync(path.join(__dirname, '../src-tauri/tauri.conf.json'), 'utf8'));
    expect(conf.app.windows[0].backgroundColor).toBe(WINDOW_BACKGROUND);
  });

  it('components use theme tokens instead of fixed colours', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of require('node:fs').readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, name.name);
        if (name.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name.name) && !full.endsWith(path.join('shared', 'theme.ts'))) {
          const src = readFileSync(full, 'utf8');
          if (/#[0-9a-fA-F]{6}\b|\b(?:text|bg|border)-(?:white|black)\b/.test(src)) offenders.push(path.relative(path.join(__dirname, '..'), full));
        }
      }
    };
    walk(path.join(__dirname, '../src'));
    expect(offenders).toEqual([]);
  });
});
