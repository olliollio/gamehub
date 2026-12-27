import { useEffect } from 'react';
import { RUST_WIPED_EVENT, type RustWiped } from '../../../shared/ipc';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { streamerView } from '../lib/streamer-mode';

/**
 * Wipe alerts (Olli, 2026-12-21): the backend watches the Rust favourites and says when one wiped;
 * this words the Windows notice in the player's language. Shows nothing in the window itself.
 */
export function WipeAlerts() {
  useEffect(() => {
    const onWiped = (e: Event) => {
      const wiped = (e as CustomEvent<RustWiped[]>).detail ?? [];
      if (!wiped.length) return;
      const streamer = streamerView();
      const title = wiped.length === 1 ? t('Rust server wiped') : t('{n} Rust servers wiped', { n: wiped.length });
      const names = wiped.slice(0, 3).map((w) => w.name).join(', ') + (wiped.length > 3 ? ` ${t('and {n} more', { n: wiped.length - 3 })}` : '');
      const body = wiped.length === 1 ? t('{name} just wiped. Fresh start: join now.', { name: streamer.name(names) }) : t('Just wiped: {names}', { names: streamer.on ? t('{n} servers', { n: wiped.length }) : names });
      void api.showNotification(title, body).catch(() => undefined);
    };
    window.addEventListener(RUST_WIPED_EVENT, onWiped);
    return () => window.removeEventListener(RUST_WIPED_EVENT, onWiped);
  }, []);
  return null;
}
