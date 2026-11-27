import { useEffect, useState } from 'react';
import type { DzsaImportPreview, DzsaImportResult } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Button, Spinner } from './ui';

const DISMISS_KEY = 'gamehub.dzsaImport.dismissed';

function dismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Welcome dialog on first start: if DZSA Launcher is installed, offer to bring over its
 * favourites and recently played servers. Shown until the user imports or says "Not now".
 */
export function DzsaImport({ onImported, onShowServers }: { onImported: () => void; onShowServers: () => void }) {
  const [preview, setPreview] = useState<DzsaImportPreview | null>(null);
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<DzsaImportResult | null>(null);

  useEffect(() => {
    void api.findDzsaImport().then((p) => {
      setPreview(p);
      setOpen(p.found && p.importedAt === null && p.favourites + p.recent > 0 && !dismissed());
    });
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

  async function runImport() {
    setRunning(true);
    const r = await api.runDzsaImport();
    setRunning(false);
    setResult(r);
    onImported();
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Import from DZSA Launcher" className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/60 backdrop-blur-[2px]">
      <div className="w-[500px] rounded-xl border border-line bg-panel p-7 shadow-2xl">
        {!result ? (
          <>
            <div className="text-xs uppercase tracking-wide text-accent">Welcome to GameHub</div>
            <h2 className="mt-1 text-xl font-semibold">Bring your servers from DZSA Launcher</h2>
            <p className="mt-3 text-sm text-muted">We found DZSA Launcher on this PC. Import your servers so they are ready here right away. DZSA Launcher itself stays unchanged.</p>
            <ul className="mt-5 space-y-2">
              <li className="flex items-center justify-between rounded-md border border-line bg-bg px-4 py-2.5 text-sm">
                <span>Favourite servers</span>
                <span className="font-semibold tabular-nums text-accent">{preview.favourites}</span>
              </li>
              <li className="flex items-center justify-between rounded-md border border-line bg-bg px-4 py-2.5 text-sm">
                <span>Recently played servers</span>
                <span className="font-semibold tabular-nums text-accent">{preview.recent}</span>
              </li>
            </ul>
            <div className="mt-6 flex items-center justify-end gap-3">
              {running ? (
                <span className="mr-auto flex items-center gap-2 text-sm text-muted">
                  <Spinner /> Checking servers…
                </span>
              ) : null}
              <Button variant="ghost" onClick={close} disabled={running}>
                Not now
              </Button>
              <Button variant="primary" onClick={runImport} disabled={running}>
                Import servers
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="text-xs uppercase tracking-wide text-good">Import finished</div>
            <h2 className="mt-1 text-xl font-semibold">Your servers are in GameHub</h2>
            <p className="mt-3 text-sm text-muted">
              Added {result.favourites} favourite{result.favourites === 1 ? '' : 's'} and {result.recent} recently played server
              {result.recent === 1 ? '' : 's'}.
              {result.skipped > 0
                ? ` ${result.skipped} saved server${result.skipped === 1 ? ' no longer answers' : 's no longer answer'} (offline or moved) and ${result.skipped === 1 ? 'was' : 'were'} left out.`
                : ''}
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Close
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setOpen(false);
                  onShowServers();
                }}
              >
                Show my servers
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
