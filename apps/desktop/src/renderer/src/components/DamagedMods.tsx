import { useEffect, useState } from 'react';
import { Wrench, X } from 'lucide-react';
import { DAMAGED_MODS_EVENT, type DamagedMod } from '../../../shared/ipc';
import { api } from '../lib/api';
import { openDownloads } from '../lib/mod-format';
import { Button } from './ui';
import { t } from '../lib/i18n';

/**
 * After DayZ closes, GameHub checks the mods the game ran with. If some look damaged (an update cut
 * short, files removed while playing), this card offers to download them again, so the next join
 * does not fail on them. Shows nothing when all mods were fine.
 */
export function DamagedMods() {
  const [mods, setMods] = useState<DamagedMod[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const take = () =>
      void api.takeDamagedMods().then((found) => {
        if (found.length) {
          setMods(found);
          setError(null);
        }
      }, () => undefined);
    take();
    window.addEventListener(DAMAGED_MODS_EVENT, take);
    return () => window.removeEventListener(DAMAGED_MODS_EVENT, take);
  }, []);

  if (!mods.length) return null;

  async function repair() {
    const result = await api.queueModDownloads(mods.map((m) => m.workshopId));
    if (!result.ok) return setError(result.error);
    setMods([]);
    if (!result.value.viaSteamApp) openDownloads();
  }

  const names = mods.slice(0, 3).map((m) => m.name).join(', ') + (mods.length > 3 ? ` ${t('and {n} more', { n: mods.length - 3 })}` : '');
  return (
    <div role="status" className="fixed right-5 bottom-5 z-40 w-[360px] rounded-box border border-box-line bg-panel p-4 shadow-2xl">
      <div className="flex items-start gap-3">
        <Wrench className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">
            {t('{n} mods from your last game need a repair', { n: mods.length })}
          </div>
          <p className="mt-1 text-xs text-muted" title={mods.map((m) => `${m.name}: ${m.problems.map((p) => t(p)).join(' ')}`).join('\n')}>
            {names}
          </p>
          {error && <p className="mt-2 text-xs text-bad">{t(error)}</p>}
          <div className="mt-3 flex gap-2">
            <Button variant="primary" onClick={repair}>
              {t('Repair now')}
            </Button>
            <Button onClick={() => setMods([])}>{t('Later')}</Button>
          </div>
        </div>
        <button type="button" onClick={() => setMods([])} aria-label={t('Close')} className="text-muted hover:text-ink">
          <X className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
