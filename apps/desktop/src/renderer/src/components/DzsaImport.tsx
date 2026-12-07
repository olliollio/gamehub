import { useEffect, useState } from 'react';
import type { DzsaImportPreview, DzsaImportResult } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Import } from 'lucide-react';
import { Button, Spinner } from './ui';
import { t } from '../lib/i18n';

const DISMISS_KEY = 'gamehub.dzsaImport.dismissed';
/** Window event that opens the dialog on demand, e.g. from Settings → Servers. */
const OPEN_EVENT = 'gamehub:open-dzsa-import';

function dismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Welcome dialog on first start: if DZSA Launcher is installed, offer to bring over its
 * favourites and recently played servers. Shown until the user imports or says "Not now";
 * afterwards it can be opened again with <DzsaImportButton />.
 */
export function DzsaImport({ onImported, onShowServers }: { onImported: () => void; onShowServers: () => void }) {
  const [preview, setPreview] = useState<DzsaImportPreview | null>(null);
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<DzsaImportResult | null>(null);
  const [manual, setManual] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);

  useEffect(() => {
    void api.findDzsaImport().then((p) => {
      setPreview(p);
      setOpen(p.found && p.importedAt === null && p.favourites + p.recent > 0 && !dismissed());
    });
    const onOpen = () =>
      void api.findDzsaImport().then((p) => {
        setPreview(p);
        setResult(null);
        setPickError(null);
        setManual(true);
        setOpen(true);
      });
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  if (!open || !preview) return null;

  function close() {
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // storage unavailable – the dialog simply shows again next start
    }
    setOpen(false);
  }

  async function chooseFolder() {
    setPicking(true);
    setPickError(null);
    const r = await api.pickDzsaFolder();
    setPicking(false);
    if (r.status === 'ok') setPreview(r.preview);
    else if (r.status === 'invalid') setPickError(t('No DZSA Launcher data in {dir}. Pick the folder that contains settings.json.', { dir: r.dir }));
  }

  const folderHint = (
    <div className="mt-4 text-xs text-muted">
      {pickError ? <p className="mb-1 text-bad">{pickError}</p> : null}
      {preview.found && preview.dir ? <span className="break-all">{t('From {dir}', { dir: preview.dir })} · </span> : null}
      <button type="button" className="text-accent hover:underline disabled:opacity-50" onClick={chooseFolder} disabled={picking || running}>
        {preview.found ? t('Choose another folder…') : t('Choose folder…')}
      </button>
    </div>
  );

  async function runImport() {
    setRunning(true);
    const r = await api.runDzsaImport();
    setRunning(false);
    setResult(r);
    onImported();
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={t('Import from DZSA Launcher')} className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/60 backdrop-blur-[2px]">
      <div className="w-[500px] rounded-box border border-box-line bg-panel p-7 shadow-2xl">
        {!result && !preview.found ? (
          <>
            <div className="text-xs uppercase tracking-wide text-accent">{t('Import')}</div>
            <h2 className="mt-1 text-xl font-semibold">{t('DZSA Launcher data not found')}</h2>
            <p className="mt-3 text-sm text-muted">
              {t('GameHub looked in the usual places (Documents\\dzsalauncher and AppData\\Local\\DZSALauncher\\data). If DZSA Launcher keeps its data somewhere else on this PC, choose that folder. It contains a file called settings.json.')}
            </p>
            {pickError ? <p className="mt-3 text-sm text-bad">{pickError}</p> : null}
            <div className="mt-6 flex justify-end gap-3">
              <Button variant="ghost" onClick={close} disabled={picking}>
                {t('Cancel')}
              </Button>
              <Button variant="primary" onClick={chooseFolder} disabled={picking}>
                {t('Choose folder…')}
              </Button>
            </div>
          </>
        ) : !result ? (
          <>
            <div className="text-xs uppercase tracking-wide text-accent">{manual ? t('Import') : t('Welcome to GameHub')}</div>
            <h2 className="mt-1 text-xl font-semibold">{t('Bring your servers from DZSA Launcher')}</h2>
            <p className="mt-3 text-sm text-muted">
              {manual ? t('Servers already in GameHub are kept; only new ones are added.') : t('We found DZSA Launcher on this PC. Import your servers so they are ready here right away.')}{' '}
              {t('DZSA Launcher itself stays unchanged.')}
            </p>
            <ul className="mt-5 space-y-2">
              <li className="flex items-center justify-between rounded-box border border-box-line bg-bg px-4 py-2.5 text-sm">
                <span>{t('Favorite servers')}</span>
                <span className="font-semibold tabular-nums text-accent">{preview.favourites}</span>
              </li>
              <li className="flex items-center justify-between rounded-box border border-box-line bg-bg px-4 py-2.5 text-sm">
                <span>{t('Recently played servers')}</span>
                <span className="font-semibold tabular-nums text-accent">{preview.recent}</span>
              </li>
            </ul>
            {folderHint}
            <div className="mt-6 flex items-center justify-end gap-3">
              {running ? (
                <span className="mr-auto flex items-center gap-2 text-sm text-muted">
                  <Spinner /> {t('Checking servers…')}
                </span>
              ) : null}
              <Button variant="ghost" onClick={close} disabled={running}>
                {manual ? t('Cancel') : t('Not now')}
              </Button>
              <Button variant="primary" onClick={runImport} disabled={running}>
                {t('Import servers')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="text-xs uppercase tracking-wide text-good">{t('Import finished')}</div>
            <h2 className="mt-1 text-xl font-semibold">{result.favourites + result.recent > 0 ? t('Your servers are in GameHub') : t('Nothing new to import')}</h2>
            <ul className="mt-5 space-y-2">
              <ResultRow label={t('Favorite servers')} added={result.favourites} known={result.favouritesKnown} />
              <ResultRow label={t('Recently played servers')} added={result.recent} known={result.recentKnown} />
            </ul>
            {result.skipped > 0 && (
              <p className="mt-4 text-sm text-muted">
                {t('{n} saved servers no longer answer (offline, closed or moved) and were left out.', { n: result.skipped })}
              </p>
            )}
            <div className="mt-6 flex justify-end gap-3">
              <Button variant="ghost" onClick={() => setOpen(false)}>
                {t('Close')}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setOpen(false);
                  onShowServers();
                }}
              >
                {t('Show favorites')}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ResultRow({ label, added, known }: { label: string; added: number; known: number }) {
  return (
    <li className="flex items-center justify-between gap-4 rounded-box border border-box-line bg-bg px-4 py-2.5 text-sm">
      <span>{label}</span>
      <span className="font-ui text-[12px] text-muted">
        <span className={`font-semibold tabular-nums ${added > 0 ? 'text-accent' : ''}`}>{t('{n} new', { n: added })}</span>
        {known > 0 && <span> · {t('{n} already in GameHub', { n: known })}</span>}
      </span>
    </li>
  );
}

/**
 * Opens the import dialog again later. Always shown, so users whose DZSA data is in an
 * unusual folder can still pick it by hand.
 */
export function DzsaImportButton() {
  return (
    <Button
      variant="ghost"
      className="shrink-0 whitespace-nowrap bg-accent/15 !text-accent hover:!bg-accent/25"
      title={t('Takes over your favorites and recent servers from the DZSA Launcher')}
      onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}
    >
      <Import className="size-3.5" aria-hidden />
      {t('Import from DZSA')}
    </Button>
  );
}
