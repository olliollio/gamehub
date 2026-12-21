import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BACKEND_TEXTS, matchBackendTemplate } from '../src/renderer/src/lib/backend-texts';
import { setLanguage, t } from '../src/renderer/src/lib/i18n';

const RUST = join(import.meta.dirname, '../src-tauri/src');

/** Sentences in the Rust sources that never reach the interface (logs, support report, Discord, dialogs). */
const NOT_SHOWN = new Set([
  'GameHub {} on {} ({})',
  'Steam path: {} (valid: {})',
  'DayZ path: {} (exe found: {}, installed in Steam: {})',
  'Choose the DZSA Launcher data folder (contains settings.json)',
  'Steamworks is only used on Windows',
  'Steam running: {}',
  'Steamworks ready: {}{}',
  'Steamworks error: {}',
  'DayZ build: {}',
  'On a server',
  'ARK: Survival Ascended',
  'DayZ Other Profiles',
  // Filled with "up to {days} days" or "over a day": both are listed.
  'Most players have been online for {how_long} without a break: likely bots',
]);

/**
 * Sentences (three words or more, starting with a capital) in the code before its tests, outside
 * comments and log lines: what the backend can send to the interface.
 */
function rustSentences(): Array<{ file: string; text: string }> {
  const out: Array<{ file: string; text: string }> = [];
  for (const file of readdirSync(RUST).filter((n) => n.endsWith('.rs'))) {
    const code = readFileSync(join(RUST, file), 'utf8').split('#[cfg(test)]')[0]!;
    for (const line of code.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || /\b(log::\w+!|println!|eprintln!|expect\()/.test(line)) continue;
      for (const m of line.matchAll(/(?<![\w\\])"((?:[^"\\]|\\.)*)"/g)) {
        const text = m[1]!.replace(/\\(["\\])/g, '$1');
        if (/^[A-Z{][^\s]*( [^\s]+){2,}$/.test(text) && /[a-z]/.test(text) && !/^[A-Z][\w-]*:\s*\{\}$/.test(text)) out.push({ file, text });
      }
    }
  }
  return out;
}

describe('backend texts', () => {
  // setLanguage() marks the page and tells the window; the tests run without either.
  Object.assign(globalThis, { document: { documentElement: {} }, window: { dispatchEvent: () => true } });
  afterEach(() => setLanguage('en'));

  it('lists every sentence the backend sends', () => {
    const missing = rustSentences().filter(({ text }) => {
      if (NOT_SHOWN.has(text) || text.startsWith('Get-CimInstance') || BACKEND_TEXTS.includes(text)) return false;
      if (!text.includes('{')) return matchBackendTemplate(text) === null;
      // A format string: filled with a sample value, it must fit one of the templates.
      return matchBackendTemplate(text.replace(/\{[^}]*\}/g, 'X')) === null;
    });
    expect(missing.map(({ file, text }) => `${file}: ${text}`)).toEqual([]);
  });

  it('translates texts with values', () => {
    setLanguage('de');
    expect(t('The SCUM server list could not be loaded. Check your internet connection and try again.')).toBe(
      'Die SCUM-Serverliste konnte nicht geladen werden. Prüfe deine Internetverbindung und versuche es erneut.',
    );
    expect(t('Enter a server address like 1.2.3.4:28015.')).toBe('Gib eine Serveradresse ein, z. B. 1.2.3.4:28015.');
    expect(t('Steam is installed but not running.')).toBe('Steam ist installiert, läuft aber nicht.');
    expect(t('Some text nobody knows')).toBe('Some text nobody knows');
  });

  it('leaves English as it is', () => {
    expect(t('Enter a server address like 1.2.3.4:2302.')).toBe('Enter a server address like 1.2.3.4:2302.');
  });
});
