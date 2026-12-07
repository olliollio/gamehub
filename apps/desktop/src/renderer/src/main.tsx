// First import: provides `window.gamehub` (the bridge to the Rust backend) before any UI module reads it.
import '../../bridge';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
