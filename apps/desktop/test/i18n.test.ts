import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LANGUAGES, pickLanguage, t, type Text } from '../src/renderer/src/lib/i18n';

const SRC = join(import.meta.dirname, '../src/renderer/src');
const SKIP = new Set(['lib/i18n.ts']);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'locales' ? [] : files(path);
    return /\.tsx?$/.test(name) && !SKIP.has(relative(SRC, path).replaceAll('\\', '/')) ? [path] : [];
  });
}

/** Every text the code passes to t('…') or msg('…'). */
function keys(): Set<string> {
  const found = new Set<string>();
  const call = /\b(?:t|msg)\(\s*(['"])((?:\\.|(?!\1).)*?)\1/g;
  for (const file of files(SRC)) {
    for (const m of readFileSync(file, 'utf8').matchAll(call)) found.add(m[2]!.replace(/\\(['"\\])/g, '$1'));
  }
  return found;
}

const places = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const forms = (text: Text) => (typeof text === 'string' ? [text] : Object.values(text));

describe('translations', () => {
  const all = keys();

  it('finds the texts in the code', () => {
    expect(all.size).toBeGreaterThan(400);
    expect(all.has('Downloads')).toBe(true);
  });

  it('has every plural form a language needs', () => {
    // French, Spanish and Portuguese use 'many' only for millions; 'other' covers that.
    const optional = (code: string, form: string) => form === 'many' && ['fr', 'es', 'pt-BR'].includes(code);
    for (const lang of LANGUAGES) {
      const forms = new Intl.PluralRules(lang.code).resolvedOptions().pluralCategories.filter((f) => !optional(lang.code, f));
      const missing = Object.entries(lang.dict).flatMap(([key, text]) =>
        typeof text === 'string' ? [] : forms.filter((f) => !(f in text)).map((f) => `${lang.code} ${f}: ${key}`),
      );
      expect(missing).toEqual([]);
    }
  });

  for (const lang of LANGUAGES.filter((l) => l.code !== 'en')) {
    it(`${lang.name} has every text`, () => {
      expect([...all].filter((k) => lang.dict[k] === undefined)).toEqual([]);
    });

    it(`${lang.name} keeps the {places}`, () => {
      const wrong = Object.entries(lang.dict).filter(([key, text]) =>
        forms(text).some((f) => places(f).some((p) => !places(key).includes(p))),
      );
      expect(wrong.map(([k]) => k)).toEqual([]);
    });

    it(`${lang.name} has no texts the code no longer uses`, () => {
      expect(Object.keys(lang.dict).filter((k) => !all.has(k))).toEqual([]);
    });
  }
});

describe('language choice', () => {
  it('follows the system language, English otherwise', () => {
    expect(pickLanguage(['de-AT', 'en-US']).code).toBe('de');
    expect(pickLanguage(['ja-JP']).code).toBe('en');
    expect(pickLanguage([]).code).toBe('en');
    expect(pickLanguage(['pt-PT']).code).toBe('pt-BR');
    expect(pickLanguage(['ru-RU']).code).toBe('ru');
  });

  it('fills places and plural forms in English', () => {
    expect(t('{n} mods missing', { n: 1 })).toBe('1 mod missing');
    expect(t('{n} mods missing', { n: 3 })).toBe('3 mods missing');
  });
});
