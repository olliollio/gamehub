import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WINDOW_BACKGROUND } from '../src/shared/theme';

const css = readFileSync(path.join(__dirname, '../src/renderer/src/styles.css'), 'utf8');

describe('theme', () => {
  it('window background matches the --color-bg token', () => {
    expect(css.match(/--color-bg:\s*(#[0-9a-fA-F]{3,8})/)?.[1]?.toLowerCase()).toBe(WINDOW_BACKGROUND.toLowerCase());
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
