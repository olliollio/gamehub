import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Badge, Button, Card, Spinner } from './ui';

/** Polls the update status; faster while something is happening. */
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
    return () => {
      alive = false;
      clearInterval(timer);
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
        title={`GameHub ${status.version} installs when you restart.`}
        className="flex h-10 items-center rounded-md bg-accent/10 px-3 font-ui text-[11px] tracking-wider text-accent uppercase transition-colors hover:bg-accent/20"
      >
        Update ready
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mb-3 w-full rounded-md border border-accent/40 bg-accent/10 px-3 py-2 text-left text-xs text-accent hover:border-accent"
    >
      <div className="font-medium">Update ready</div>
      <div className="mt-0.5 text-muted">GameHub {status.version} installs when you restart.</div>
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
        <h2 className="text-sm font-semibold">Updates</h2>
        <span className="font-ui text-xs text-muted">GameHub {status.currentVersion}</span>
        {status.state === 'up-to-date' && <Badge tone="good">up to date</Badge>}
        {status.state === 'ready' && <Badge tone="accent">{status.version} ready</Badge>}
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
              Restart to update
            </Button>
          ) : (
            <Button onClick={check} disabled={checking || status.state === 'checking' || status.state === 'downloading'}>
              Check for updates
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
      return s.error;
    case 'checking':
      return 'Looking for a new version…';
    case 'downloading':
      return `Downloading GameHub ${s.version ?? ''} in the background${s.percent ? ` (${s.percent} %)` : ''}…`;
    case 'ready':
      return 'The new version is downloaded. It installs when you restart GameHub, or the next time you close it.';
    case 'error':
      return s.error;
    case 'up-to-date':
      return s.checkedAt ? `Last checked ${new Date(s.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : null;
    default:
      return 'GameHub checks for updates in the background.';
  }
}
