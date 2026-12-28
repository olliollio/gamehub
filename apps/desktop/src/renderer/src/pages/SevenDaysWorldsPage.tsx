import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, Eraser, RefreshCw } from 'lucide-react';
import type { SavedServer, SevenDaysWorld, SevenDaysWorlds, Settings } from '../../../shared/ipc';
import { api, formatBytes } from '../lib/api';
import { formatAgo } from '../lib/ago';
import { msg, t } from '../lib/i18n';
import { useStreamerMode } from '../lib/streamer-mode';
import { ServerAddress, ServerName } from '../components/StreamerMode';
import { Button, Card, Checkbox, HoldToConfirmButton, HoldToDeleteButton, Notice, Spinner } from '../components/ui';
import { useHoverGlide } from '../components/HoverGlide';
import { getWorldsKeepDays } from '../lib/prefs';
import { Turn } from '../components/Turn';

const DAY = 86_400_000;

/** Errors of delete_sevendays_worlds (lib.rs, sevendays_worlds.rs), listed so they get translated. */
export const WORLD_ERRORS = [
  msg('Close 7 Days to Die first. It uses its worlds while it runs.'),
  msg('The folder of 7 Days to Die was not found.'),
  msg('A world could not be deleted. Close 7 Days to Die and try again.'),
  msg('This is not a world folder of 7 Days to Die.'),
];
const key = (s: SavedServer) => `${s.host}:${s.port}`;

/**
 * Worlds 7 Days to Die downloaded from servers (Olli, 2026-12-18): the game keeps each one (70–200 MB)
 * for the next join and never deletes it by itself. Lists them with server, size and last use, and
 * deletes single worlds or all that are not needed (like Clean up on the DayZ mods page).
 */
export function SevenDaysWorldsPage({ settings }: { settings: Settings }) {
  const [data, setData] = useState<SevenDaysWorlds | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [cleanUp, setCleanUp] = useState(false);
  const rowGlide = useHoverGlide<HTMLDivElement>();
  const streamer = useStreamerMode();
  const worldName = (w: { worldName?: string | null }) => (w.worldName ? streamer.map(w.worldName) : null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.listSevenDaysWorlds());
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => void load(), [load]);

  /** Server name by `ip:port`, from favorites and played servers. */
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of [...settings.sevenDaysRecent, ...settings.sevenDaysFavorites]) if (s.name) map.set(key(s), s.name);
    return map;
  }, [settings.sevenDaysFavorites, settings.sevenDaysRecent]);
  const favorites = useMemo(() => new Set(settings.sevenDaysFavorites.map(key)), [settings.sevenDaysFavorites]);
  const isFavorite = (w: SevenDaysWorld) => w.servers.some((s) => favorites.has(s));
  const serverName = (w: SevenDaysWorld) => w.servers.map((s) => names.get(s)).find(Boolean) ?? null;

  async function remove(ids: string[]) {
    setMessage(null);
    const result = await api.deleteSevenDaysWorlds(ids);
    if (result.ok) setMessage({ tone: 'good', text: t('{size} freed.', { size: formatBytes(result.value) }) });
    else setMessage({ tone: 'bad', text: t(result.error) });
    await load();
  }

  const worlds = data?.worlds ?? [];
  const total = worlds.reduce((sum, w) => sum + w.size, 0);
  const now = Date.now();

  return (
    <div className="flex h-full flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">{t('Worlds')}</h1>
        {data && (
          <span className="font-ui text-[11px] uppercase tracking-wide text-muted">
            {t('{n} worlds', { n: worlds.length })} · {t('{size} on disk', { size: formatBytes(total) })}
          </span>
        )}
      </div>

      <div className="-mt-1 mb-3 flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={() => setCleanUp(true)} disabled={worlds.length === 0} title={t("Delete worlds you don't need, to free disk space")}>
          <Eraser className="size-4" aria-hidden />
          {t('Clean up')}
        </Button>
        <Button variant="secondary" className="px-2.5!" onClick={() => void load()} disabled={loading} title={t('Reload worlds')} aria-label={t('Reload worlds')}>
          <Turn on={loading}>
            <RefreshCw className="size-4" aria-hidden />
          </Turn>
        </Button>
      </div>

      {data?.gameRunning && <Notice>{t('7 Days to Die is running. Close it to delete worlds.')}</Notice>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <Card className="@container min-h-0 flex-1 overflow-auto">
        <p className="border-b border-line/60 px-4 py-2.5 text-xs text-muted">
          {t('When you join a server, 7 Days to Die downloads its world and keeps it for the next join. It never deletes one by itself. A deleted world downloads again the next time you join that server.')}
        </p>
        {!data ? (
          <div className="flex items-center gap-2 p-5 text-muted">
            <Spinner />
          </div>
        ) : worlds.length === 0 ? (
          <div className="px-5 py-16 text-center text-muted">{t("No downloaded worlds yet. 7 Days to Die downloads a server's world the first time you join it.")}</div>
        ) : (
          <div ref={rowGlide.ref} {...rowGlide.handlers} className="relative">
            {rowGlide.highlight}
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-panel text-left font-ui text-[11px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-2 font-medium">{t('Server')}</th>
                  <th className="hidden @3xl:table-cell px-3 py-2 font-medium">{t('Version')}</th>
                  <th className="px-3 py-2 font-medium">{t('Size')}</th>
                  <th className="hidden @2xl:table-cell px-3 py-2 font-medium">{t('Last used')}</th>
                  <th className="sticky right-0 bg-panel px-4 py-2 text-right font-medium">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {worlds.map((w) => {
                  const name = serverName(w);
                  return (
                    <tr key={w.id} data-glide="" className="relative border-t border-line/60">
                      <td className="w-full max-w-0 px-4 py-2">
                        <div className="truncate" title={streamer.on ? undefined : (name ?? w.servers.join(', '))}>
                          {isFavorite(w) && <span className="mr-1.5 text-accent">★</span>}
                          {(name && <ServerName real={name} />) ?? worldName(w) ?? <span className="text-muted">{t('Unknown server')}</span>}
                        </div>
                        <div className="truncate font-ui text-[11px] text-muted" title={[worldName(w), ...w.servers.map(streamer.address)].filter(Boolean).join(' · ')}>
                          {streamer.on ? (
                            <>
                              {name && worldName(w) ? `${worldName(w)} · ` : ''}
                              <ServerAddress real={w.servers[0] ?? ''} />
                            </>
                          ) : (
                            [name ? w.worldName : null, ...w.servers].filter(Boolean).join(' · ') || w.id
                          )}
                          {!w.complete && <span className="text-warn"> · {t('Download not finished')}</span>}
                        </div>
                      </td>
                      <td className="hidden @3xl:table-cell px-3 py-2 font-mono text-[13px] whitespace-nowrap text-muted">{w.gameVersion ?? '–'}</td>
                      <td className="px-3 py-2 font-mono text-[13px] whitespace-nowrap text-muted tabular-nums">{formatBytes(w.size)}</td>
                      <td className="hidden @2xl:table-cell px-3 py-2 font-mono text-[13px] whitespace-nowrap text-muted tabular-nums">{formatAgo(w.lastUsed, now)}</td>
                      <td className="sticky right-0 px-4 py-2">
                        <div className="flex justify-end">
                          <HoldToDeleteButton title={t('Hold to delete this world')} label={t('Delete world')} onConfirm={() => void remove([w.id])} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {cleanUp && (
        <CleanUpWorlds
          worlds={worlds}
          isFavorite={isFavorite}
          label={(w) => (streamer.on ? (worldName(w) ?? t('Hidden server')) : (serverName(w) ?? w.worldName ?? w.servers[0] ?? w.id))}
          gameRunning={!!data?.gameRunning}
          onCancel={() => setCleanUp(false)}
          onConfirm={(ids) => {
            setCleanUp(false);
            void remove(ids);
          }}
        />
      )}
    </div>
  );
}

function CleanUpWorlds({
  worlds,
  isFavorite,
  label,
  gameRunning,
  onCancel,
  onConfirm,
}: {
  worlds: SevenDaysWorld[];
  isFavorite: (w: SevenDaysWorld) => boolean;
  label: (w: SevenDaysWorld) => string;
  gameRunning: boolean;
  onCancel: () => void;
  onConfirm: (ids: string[]) => void;
}) {
  const [keepFavorites, setKeepFavorites] = useState(true);
  const [keepRecent, setKeepRecent] = useState(true);
  const [showList, setShowList] = useState(false);
  const now = Date.now();
  const [keepDays] = useState(getWorldsKeepDays);
  const recent = (w: SevenDaysWorld) => w.lastUsed !== null && now - w.lastUsed < keepDays * DAY;
  const candidates = worlds.filter((w) => !(keepFavorites && isFavorite(w))).filter((w) => !(keepRecent && recent(w)));
  const size = candidates.reduce((s, w) => s + w.size, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/50" onClick={onCancel}>
      <div className="w-[500px] max-w-full cut-box border border-box-line bg-panel p-5 shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('Clean up worlds')}>
        <h2 className="text-lg font-semibold">{t('Clean up worlds')}</h2>
        <p className="mt-2 text-sm text-muted">{t('Deletes the worlds you choose. 7 Days to Die downloads a world again when you join its server.')}</p>
        <div className="mt-4 flex flex-col gap-2.5 text-sm">
          <label className="flex cursor-pointer items-center gap-2.5">
            <Checkbox label={t('Keep worlds of favorite servers')} checked={keepFavorites} onChange={setKeepFavorites} />
            {t('Keep worlds of favorite servers')} <span className="font-ui text-[12px] text-muted">{worlds.filter(isFavorite).length}</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5">
            <Checkbox label={t('Keep worlds used in the last {n} days', { n: keepDays })} checked={keepRecent} onChange={setKeepRecent} />
            {t('Keep worlds used in the last {n} days', { n: keepDays })} <span className="font-ui text-[12px] text-muted">{worlds.filter(recent).length}</span>
          </label>
        </div>
        <div className="mt-4 cut-button bg-panel-2 px-4 py-3">
          <div className="font-mono text-2xl font-semibold tabular-nums">
            {formatBytes(size)} <span className="text-sm font-normal text-muted">{t('freed')}</span>
          </div>
          <button
            type="button"
            onClick={() => setShowList((v) => !v)}
            disabled={candidates.length === 0}
            className="mt-1 flex items-center gap-1 font-ui text-[12px] text-muted hover:text-ink disabled:hover:text-muted"
          >
            <ChevronRight className={`size-3.5 transition-transform ${showList ? 'rotate-90' : ''}`} aria-hidden />
            {t('Worlds to delete: {n}', { n: candidates.length })}
          </button>
          {showList && candidates.length > 0 && (
            <ul className="mt-2 max-h-56 overflow-auto pr-1 text-sm">
              {candidates.map((w) => (
                <li key={w.id} className="flex items-center gap-2.5 py-1">
                  <span className="min-w-0 flex-1 truncate">{label(w)}</span>
                  <span className="font-mono text-[11px] text-muted">{formatBytes(w.size)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {gameRunning && <Notice>{t('7 Days to Die is running. Close it to delete worlds.')}</Notice>}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel}>
            {t('Cancel')}
          </Button>
          <HoldToConfirmButton disabled={candidates.length === 0 || gameRunning} title={t('Hold to delete')} onConfirm={() => onConfirm(candidates.map((w) => w.id))}>
            {t('Hold to delete ({n})', { n: candidates.length })}
          </HoldToConfirmButton>
        </div>
      </div>
    </div>
  );
}
