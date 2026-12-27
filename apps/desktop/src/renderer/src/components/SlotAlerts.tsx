import { useEffect } from 'react';
import { Bell, BellOff, BellRing } from 'lucide-react';
import type { GameId, ServerDetails } from '../../../shared/ipc';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { getSlotWatches, isFull, isWatched, toggleSlotWatch, unwatchSlot, useIsWatched, useSlotWatches, type SlotWatch } from '../lib/slot-watch';
import { streamerView } from '../lib/streamer-mode';
import { Button } from './ui';

/** How often a watched server is asked. SCUM and ARK servers only answer through the list, which changes less often. */
const ASK_MS = 25_000;
const ASK_LIST_MS = 60_000;

function notify(w: SlotWatch, s: { players: number; maxPlayers: number }): Promise<void> {
  return api.showNotification(t('A slot is free'), t('{name}: {players}/{max} players. Click here to join.', { name: streamerView().name(w.name), players: s.players, max: s.maxPlayers }), { game: w.game, address: w.address });
}

/** Asks the watched servers and shows a Windows notice once a slot is free; a click on it joins. Shows nothing itself. */
export function SlotAlerts() {
  const watches = useSlotWatches();
  const watching = watches.length > 0;
  useEffect(() => {
    if (!watching) return;
    const asked = new Map<string, number>();
    const ask = async (w: SlotWatch) => {
      const result = await api.refreshServer(w.address, w.queryPort, w.game);
      // No answer (restarting?): keep asking. Stopped meanwhile: no notice.
      if (!result.ok || isFull(result.value) || !isWatched(w.address)) return;
      unwatchSlot(w.address);
      await notify(w, result.value);
    };
    const tick = () => {
      const now = Date.now();
      for (const w of getSlotWatches()) {
        const every = w.game === 'scum' || w.game === 'asa' ? ASK_LIST_MS : ASK_MS;
        if (now - (asked.get(w.address) ?? 0) < every) continue;
        asked.set(w.address, now);
        void ask(w).catch(() => undefined);
      }
    };
    tick();
    const timer = setInterval(tick, 5_000);
    return () => clearInterval(timer);
  }, [watching]);
  return null;
}

/** The server's entry in the watch list. */
export function slotWatchOf(game: GameId, s: { host: string; port: number; queryPort: number; name: string }): SlotWatch {
  return { game, address: `${s.host}:${s.port}`, queryPort: s.queryPort, name: s.name };
}

/** Right-click entry of a full (or watched) server; false when it has free slots. */
export function slotWatchMenuItem(game: GameId, s: Parameters<typeof slotWatchOf>[1] & Parameters<typeof isFull>[0]) {
  const watch = slotWatchOf(game, s);
  const on = isWatched(watch.address);
  return (on || isFull(s)) && { label: on ? t('Stop watching for a free slot') : t('Tell me when a slot is free'), icon: on ? BellOff : Bell, onSelect: () => toggleSlotWatch(watch) };
}

/** Right-click entry of the development app only: the notice for this server after 3 seconds, without waiting for a slot. */
export function slotNoticeTestItem(game: GameId, s: Parameters<typeof slotWatchOf>[1] & { players: number; maxPlayers: number }) {
  return import.meta.env.DEV && { label: 'Dev: "slot is free" in 3 s', icon: BellRing, onSelect: () => void setTimeout(() => void notify(slotWatchOf(game, s), s), 3000) };
}

/** Above Join on a full server: "Tell me when a slot is free", then what GameHub is doing and Stop. */
export function SlotWatchButton({ game, server }: { game: GameId; server: ServerDetails }) {
  const watch = slotWatchOf(game, server);
  const on = useIsWatched(watch.address);
  if (on) {
    return (
      <div className="flex items-center gap-3 cut-button bg-panel-2 py-1.5 pr-1.5 pl-3 text-sm">
        <BellRing className="size-4 shrink-0 text-accent" aria-hidden />
        <span className="min-w-0 flex-1 text-muted">{t('Waiting for a free slot. Keep GameHub open, Windows will tell you.')}</span>
        <Button variant="ghost" className="shrink-0" onClick={() => toggleSlotWatch(watch)}>
          {t('Stop')}
        </Button>
      </div>
    );
  }
  if (!isFull(server)) return null;
  return (
    <Button variant="secondary" className="w-full" onClick={() => toggleSlotWatch(watch)} title={t('GameHub keeps asking the server and shows a Windows notice. Click it to join.')}>
      <Bell className="size-4" aria-hidden />
      {t('Tell me when a slot is free')}
    </Button>
  );
}

/** Bell after the name of a server GameHub watches for a free slot. */
export function SlotWatchMark({ address }: { address: string }) {
  if (!useIsWatched(address)) return null;
  return (
    <span className="shrink-0 text-accent" title={t('Waiting for a free slot')}>
      <BellRing className="size-3.5" aria-label={t('Waiting for a free slot')} />
    </span>
  );
}
