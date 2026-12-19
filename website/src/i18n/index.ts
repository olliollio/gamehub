/*
 * Languages of the website. English lives at the base path (ollio.de/gamehub/), every other
 * language in its own folder (ollio.de/gamehub/de/). Add a language here and in its text file;
 * pages, the language menu and the hreflang links follow from this list.
 */
import { en, type Text } from './en';
import { de } from './de';
import { fr } from './fr';
import { es } from './es';
import { ptBR } from './pt-BR';
import { pl } from './pl';
import { cs } from './cs';
import { ru } from './ru';
import { uk } from './uk';

export const LANGUAGES = [
  { code: 'en', short: 'EN', name: 'English', text: en },
  { code: 'de', short: 'DE', name: 'Deutsch', text: de },
  { code: 'fr', short: 'FR', name: 'Français', text: fr },
  { code: 'es', short: 'ES', name: 'Español', text: es },
  { code: 'pt-BR', short: 'PT', name: 'Português (Brasil)', text: ptBR },
  { code: 'pl', short: 'PL', name: 'Polski', text: pl },
  { code: 'cs', short: 'CS', name: 'Čeština', text: cs },
  { code: 'ru', short: 'RU', name: 'Русский', text: ru },
  { code: 'uk', short: 'UA', name: 'Українська', text: uk },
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

/**
 * The part of an address after the language, e.g. `rust/` for `/gamehub/de/rust/`, empty on a start
 * page. Used to switch the language and stay on the same page.
 */
export function pageOf(url: URL): string {
  const rest = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname.replace(/^\//, '');
  const parts = rest.split('/').filter(Boolean);
  if (parts[0] && LANGUAGES.some((l) => l.code === parts[0] && l.code !== DEFAULT_LANG)) parts.shift();
  return parts.length ? `${parts.join('/')}/` : '';
}

/** Address of a page in a language: the start page (`/gamehub/de/`) or another page (`/gamehub/de/rust/`). */
export function pathOf(lang: Lang, page = ''): string {
  return (lang === DEFAULT_LANG ? base : `${base}${lang}/`) + page;
}

/** Fills `{name}` placeholders. */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

export type { Text };
