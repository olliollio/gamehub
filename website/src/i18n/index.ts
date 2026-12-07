/*
 * Languages of the website. English lives at the base path (ollio.de/gamehub/), every other
 * language in its own folder (ollio.de/gamehub/de/). Add a language here and in its text file;
 * pages, the language menu and the hreflang links follow from this list.
 */
import { en, type Text } from './en';
import { de } from './de';

export const LANGUAGES = [
  { code: 'en', short: 'EN', name: 'English', text: en },
  { code: 'de', short: 'DE', name: 'Deutsch', text: de },
] as const;

export type Lang = (typeof LANGUAGES)[number]['code'];
export const DEFAULT_LANG: Lang = 'en';

const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');

/** The language of a page, from its address (`/gamehub/de/` → `de`). */
export function langOf(url: URL): Lang {
  const rest = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname.replace(/^\//, '');
  const first = rest.split('/')[0] ?? '';
  return LANGUAGES.find((l) => l.code === first && l.code !== DEFAULT_LANG)?.code ?? DEFAULT_LANG;
}

/** All text of the page at this address. */
export function textOf(url: URL): Text {
  const lang = langOf(url);
  return LANGUAGES.find((l) => l.code === lang)!.text;
}

/** Address of the start page in a language, e.g. `/gamehub/de/`. */
export function pathOf(lang: Lang): string {
  return lang === DEFAULT_LANG ? base : `${base}${lang}/`;
}

/** Fills `{name}` placeholders. */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

export type { Text };
