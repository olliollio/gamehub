// First import: provides `window.gamehub` (the bridge to the Rust backend) before any UI module reads it.
import '../../bridge';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot, type Root as ReactRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { initTheme } from './lib/theme';
import { language, onLanguageChange } from './lib/i18n';

initTheme();

/**
 * A new language draws the interface anew (App with the language as key), so every text, also in
 * memoised rows, is in the new language. Downloads and the server list live in the background part
 * and stay; on-screen choices such as open filters start fresh.
 */
function Root() {
  const [lang, setLang] = useState(language().code);
  useEffect(() => onLanguageChange(() => setLang(language().code)), []);
  return <App key={lang} />;
}

// Development: when a change (e.g. new translations from a git pull) runs this file again, the
// app draws into the same root instead of starting a second copy on top that loads every list again.
const holder = window as unknown as { __gamehubRoot?: ReactRoot };
holder.__gamehubRoot ??= createRoot(document.getElementById('root')!);
holder.__gamehubRoot.render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
