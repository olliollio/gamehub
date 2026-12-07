import { useEffect, useState } from 'react';
import { UPDATE_STATUS_EVENT, type UpdateStatus } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Badge, Button, Card, Spinner } from './ui';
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
    case 'error':
      return s.error && t(s.error);
    case 'up-to-date':
      return s.checkedAt ? t('Last checked {time}.', { time: new Date(s.checkedAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) }) : null;
    default:
      return t('GameHub checks for updates in the background.');
  }
}
