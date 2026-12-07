import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { UPDATE_STATUS_EVENT, type UpdateStatus } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Badge, Button, Card, CloseButton, Spinner } from './ui';
import { locale, t } from '../lib/i18n';

/** Update status: read when the app reports a change, and polled as a fallback (faster while busy). */
function useUpdateStatus(): [UpdateStatus | null, (s: UpdateStatus) => void] {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const busy = status?.state === 'checking' || status?.state === 'downloading';
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const next = await api.getUpdateStatus();
      if (alive) setStatus(next);
    };
    void tick();
    const timer = setInterval(tick, busy ? 1000 : 60_000);
    const onChange = () => void tick();
    window.addEventListener(UPDATE_STATUS_EVENT, onChange);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener(UPDATE_STATUS_EVENT, onChange);
    };
  }, [busy]);
  return [status, setStatus];
}

/** Sidebar note once a new version is downloaded. */
export function UpdateHint({ onOpen, compact = false }: { onOpen: () => void; compact?: boolean }) {
  const [status] = useUpdateStatus();
  if (status?.state !== 'ready') return null;
  if (compact) {
    return (
      <button
        type="button"
        onClick={onOpen}
        title={t('GameHub {version} installs when you restart.', { version: status.version ?? '' })}
        className="flex h-10 items-center rounded-md bg-accent/10 px-3 font-ui text-[11px] tracking-wider text-accent uppercase transition-colors hover:bg-accent/20"
      >
        {t('Update ready')}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mb-3 w-full rounded-md border border-accent/40 bg-accent/10 px-3 py-2 text-left text-xs text-accent hover:border-accent"
    >
      <div className="font-medium">{t('Update ready')}</div>
      <div className="mt-0.5 text-muted">{t('GameHub {version} installs when you restart.', { version: status.version ?? '' })}</div>
    </button>
  );
}

/**
 * A downloaded update while GameHub is open: a clear note bottom right ("Restart now" / "Later").
 * Right after start the backend installs at once instead; then, and after "Restart now", a
 * full-window note says GameHub is updating, so the short close and restart never look like a crash.
 */
export function UpdatePrompt() {
  const [status] = useUpdateStatus();
  const [later, setLater] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  if (!status) return null;
  const version = status.version ?? '';

  if (status.state === 'installing' || restarting) {
    return (
      <div role="dialog" aria-modal="true" aria-label={t('Updating GameHub to {version}…', { version })} className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/60 backdrop-blur-[3px]">
        <div className="w-[420px] rounded-xl border border-accent/50 bg-bg/90 p-8 text-center shadow-2xl">
          <div className="text-xl font-semibold text-accent">{t('Updating GameHub to {version}…', { version })}</div>
          <div className="mt-6 h-1.5 overflow-hidden rounded-full bg-accent/20">
            <div className="launch-bar h-full w-1/3 rounded-full bg-accent" />
          </div>
          <p className="mt-5 text-sm text-muted">{t('GameHub starts again by itself in a few seconds.')}</p>
        </div>
      </div>
    );
  }

  if (status.state !== 'ready' || later === version) return null;
  return (
    <div role="status" className="fixed right-5 bottom-5 z-40 w-[380px] rounded-box border border-accent/50 bg-panel p-4 shadow-2xl">
      <div className="flex items-start gap-3">
        <Sparkles className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">{t('GameHub {version} is ready', { version })}</div>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">{t('Restart now to install it. Otherwise it installs the next time you close GameHub.')}</p>
          <div className="mt-3 flex items-center gap-2">
            <Button
              variant="primary"
              onClick={async () => {
                setRestarting(true);
                if (!(await api.installUpdate())) setRestarting(false);
              }}
            >
              {t('Restart now')}
            </Button>
            <Button onClick={() => setLater(version)}>{t('Later')}</Button>
          </div>
        </div>
        <CloseButton onClick={() => setLater(version)} />
      </div>
    </div>
  );
}

/** Settings card: current version, update state, check and restart buttons. */
export function UpdateCard() {
  const [status, setStatus] = useUpdateStatus();
  const [checking, setChecking] = useState(false);
  if (!status) return null;

  async function check() {
    setChecking(true);
    try {
      setStatus(await api.checkForUpdates());
    } finally {
      setChecking(false);
    }
  }

  const line = describe(status);
  return (
    <Card className="space-y-3 p-5">
      <div className="flex items-center gap-3">
        <h2 className="text-sm font-semibold">{t('Updates')}</h2>
        <span className="font-ui text-xs text-muted">GameHub {status.currentVersion}</span>
        {status.state === 'up-to-date' && <Badge tone="good">{t('up to date')}</Badge>}
        {status.state === 'ready' && <Badge tone="accent">{t('{version} ready', { version: status.version ?? '' })}</Badge>}
      </div>
      {line && (
        <p className={`flex items-center gap-2 text-sm ${status.state === 'error' ? 'text-bad' : 'text-muted'}`}>
          {(status.state === 'checking' || status.state === 'downloading') && <Spinner />}
          {line}
        </p>
      )}
      {status.state !== 'disabled' && (
        <div className="flex items-center gap-3">
          {status.state === 'ready' ? (
            <Button variant="primary" onClick={() => void api.installUpdate()}>
              {t('Restart to update')}
            </Button>
          ) : (
            <Button onClick={check} disabled={checking || status.state === 'checking' || status.state === 'downloading'}>
              {t('Check for updates')}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

function describe(s: UpdateStatus): string | null {
  switch (s.state) {
    case 'disabled':
      return s.error && t(s.error);
    case 'checking':
      return t('Looking for a new version…');
    case 'downloading':
      return s.percent
        ? t('Downloading GameHub {version} in the background ({percent} %)…', { version: s.version ?? '', percent: s.percent })
        : t('Downloading GameHub {version} in the background…', { version: s.version ?? '' });
    case 'ready':
      return t('The new version is downloaded. It installs when you restart GameHub, or the next time you close it.');
    case 'installing':
      return t('Updating GameHub to {version}…', { version: s.version ?? '' });
    case 'error':
      return s.error && t(s.error);
    case 'up-to-date':
      return s.checkedAt ? t('Last checked {time}.', { time: new Date(s.checkedAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) }) : null;
    default:
      return t('GameHub checks for updates in the background.');
  }
}
