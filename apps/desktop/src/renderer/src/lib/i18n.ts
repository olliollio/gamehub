/*
 * Interface languages.
 *
 * The English text in the code is the key: `t('Downloads')`, `t('{n} failed', { n: 3 })`. Each
 * language file in ../locales maps those English texts to its own; whatever a language lacks
 * shows in English. A test (test/i18n.test.ts) lists every t('…') in the code and checks that
 * each language has it.
 *
 * Counted texts ({n}) may be given per plural form (Intl.PluralRules: one, few, many, other), so
 * Polish, Czech and Russian get their own forms.
 *
 * Texts the backend sends (errors, setup problems) are listed in backend-texts.ts; t() also
 * translates those that carry values, by matching them against their templates there.
 *
 * Changing the language re-renders the whole interface (App remounts with the language as key),
 * so plain `t()` calls during render are always in the current language.
 */
import { cs } from '../locales/cs';
import { de } from '../locales/de';
import { en } from '../locales/en';
import { es } from '../locales/es';
import { fr } from '../locales/fr';
import { pl } from '../locales/pl';
import { ptBR } from '../locales/pt-BR';
import { ru } from '../locales/ru';
import { uk } from '../locales/uk';
import { matchBackendTemplate } from './backend-texts';

/** A translation: plain text, or one text per plural form for texts with a count {n}. */
export type Text = string | Partial<Record<Intl.LDMLPluralRule, string>>;
export type Dictionary = Record<string, Text>;

export interface Language {
  /** BCP 47 code, also used for numbers and dates. */
  code: string;
  /** Short form next to the globe in the top bar. */
  short: string;
  /** Name in the language itself, as the picker lists it. */
  name: string;
  dict: Dictionary;
}

/** Offered languages. To add one: a file in ../locales and a line here. */
export const LANGUAGES: Language[] = [
  { code: 'en', short: 'EN', name: 'English', dict: en },
  { code: 'de', short: 'DE', name: 'Deutsch', dict: de },
  { code: 'fr', short: 'FR', name: 'Français', dict: fr },
  { code: 'es', short: 'ES', name: 'Español', dict: es },
  { code: 'pt-BR', short: 'PT', name: 'Português (Brasil)', dict: ptBR },
  { code: 'pl', short: 'PL', name: 'Polski', dict: pl },
  { code: 'cs', short: 'CS', name: 'Čeština', dict: cs },
  { code: 'ru', short: 'RU', name: 'Русский', dict: ru },
  { code: 'uk', short: 'UA', name: 'Українська', dict: uk },
];

const STORAGE_KEY = 'gamehub.language';
const EVENT = 'gamehub:language';

/** The language that fits the system's (Windows) language list best; English when none is offered. */
export function pickLanguage(wanted: readonly string[]): Language {
  for (const tag of wanted) {
    const lower = tag.toLowerCase();
    const exact = LANGUAGES.find((l) => l.code.toLowerCase() === lower);
    if (exact) return exact;
    const base = lower.split('-')[0];
    const same = LANGUAGES.find((l) => l.code.toLowerCase().split('-')[0] === base);
    if (same) return same;
  }
  return LANGUAGES[0]!;
}

function initial(): Language {
  // Tests run outside a window and expect English, whatever the machine's language.
  if (typeof window === 'undefined') return LANGUAGES[0]!;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    const found = LANGUAGES.find((l) => l.code === saved);
    if (found) return found;
  } catch {
    // no storage: follow the system
  }
  const system = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  return pickLanguage(system.filter(Boolean));
}

let current: Language = initial();
if (typeof document !== 'undefined') document.documentElement.lang = current.code;

export function language(): Language {
  return current;
}

/** Locale for numbers and dates, matching the interface language. */
export function locale(): string {
  return current.code;
}

export function setLanguage(code: string): void {
  const next = LANGUAGES.find((l) => l.code === code);
  if (!next || next === current) return;
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Not stored: holds until GameHub restarts.
  }
  document.documentElement.lang = code;
  window.dispatchEvent(new Event(EVENT));
}

/** Calls `listener` when the language changes; returns the unsubscribe. */
export function onLanguageChange(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

type Params = Record<string, string | number>;

function pick(text: Text, lang: Language, params?: Params): string | undefined {
  if (typeof text === 'string') return text;
  const n = params?.n;
  const form = typeof n === 'number' ? new Intl.PluralRules(lang.code).select(n) : 'other';
  return text[form] ?? text.other;
}

function fill(text: string, params?: Params): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (all, name: string) => {
    const v = params[name];
    if (v === undefined) return all;
    return typeof v === 'number' ? v.toLocaleString(current.code) : v;
  });
}

/** Marks a text for translation where it is defined; `t()` translates it where it is shown. */
export const msg = (key: string): string => key;

/**
 * The text in the interface language. `key` is the English text; `{name}` places are filled from
 * `params` (numbers formatted for the language). A count goes in `n` and picks the plural form.
 */
export function t(key: string, params?: Params): string {
  const own = current.dict[key];
  // A backend text with values filled in ("The SCUM server list …"): translate its template.
  if (own === undefined && !params && current !== LANGUAGES[0]) {
    const found = matchBackendTemplate(key);
    if (found) return t(found.template, found.params);
  }
  const text = (own !== undefined ? pick(own, current, params) : undefined) ?? pick(en[key] ?? key, LANGUAGES[0]!, params) ?? key;
  return fill(text, params);
}
