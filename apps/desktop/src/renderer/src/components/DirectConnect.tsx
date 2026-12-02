import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { LocalServer } from '../../../shared/ipc';
import { api } from '../lib/api';
import { RefreshCw } from 'lucide-react';
import { Badge, Button, Input, Notice, Spinner } from './ui';
import { getScanLan } from '../lib/prefs';
import { useHoverGlide } from './HoverGlide';

const HEAD = 'font-ui text-[11px] tracking-wider text-muted uppercase';

/**
 * "Direct connect" tab on Browse: join by address. Below it, DayZ servers running on this PC
 * (or, with "Scan home network" on in Settings, on another computer at home). Picking one opens
 * it in the details column like any other server, so its mods are checked before the join.
 */
export function DirectConnect({
  loading,
  error,
  onQuery,
}: {
  loading: boolean;
  error: string | null;
  onQuery: (address: string, queryPort?: number) => void;
}) {
  const [address, setAddress] = useState('');
  const [servers, setServers] = useState<LocalServer[]>([]);
  const [scanning, setScanning] = useState(false);
  // Home network scan is switched on in Settings → Servers.
  const [lan] = useState(getScanLan);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const glide = useHoverGlide<HTMLUListElement>();

  const discover = useCallback(async (includeLan: boolean) => {
    setScanning(true);
    try {
      setServers(await api.discoverLocalServers(includeLan));
      setCheckedAt(Date.now());
    } finally {
      setScanning(false);
    }
  }, []);

  // This PC is always checked; the network only when the player switched it on.
  useEffect(() => {
    void discover(lan);
  }, [discover, lan]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (address.trim()) onQuery(address.trim());
  }

  const onPc = servers.filter((s) => s.source === 'pc');
  const onLan = servers.filter((s) => s.source === 'lan');

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-5">
      <div className="max-w-xl space-y-8">
        <form onSubmit={submit} className="space-y-2">
          <label htmlFor="address" className={`block ${HEAD}`}>
            Server address
          </label>
          <div className="flex gap-2">
            <Input id="address" autoFocus placeholder="IP:Port, e.g. 1.2.3.4:2302" value={address} onChange={(e) => setAddress(e.target.value)} />
            <Button type="submit" variant="primary" disabled={loading}>
              {loading ? <Spinner /> : 'Go'}
            </Button>
          </div>
          <p className="font-ui text-[11px] leading-snug text-muted">Join a server that is not in the list, e.g. one whose address was posted on Discord. Without a port, 2302 is used.</p>
          {error && <Notice tone="bad">{error}</Notice>}
        </form>

        <section className="space-y-2">
          <div className="flex items-center gap-2">
            <h3 className={`flex-1 ${HEAD}`}>{lan ? 'On this PC and at home' : 'Running on this PC'}</h3>
            <button
              type="button"
              onClick={() => discover(lan)}
              disabled={scanning}
              title={scanning ? 'Searching…' : checkedAt ? `Search again (last checked ${new Date(checkedAt).toLocaleTimeString()})` : 'Search again'}
              aria-label="Search again"
              className="flex size-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-panel-2 hover:text-ink disabled:cursor-default"
            >
              <RefreshCw className={`size-3.5 ${scanning ? 'animate-spin' : ''}`} aria-hidden />
            </button>
          </div>
          {servers.length === 0 ? (
            <p className="font-ui text-[11px] leading-snug text-muted">
              {scanning
                ? 'Searching…'
                : lan
                  ? 'No DayZ server found on this PC or at home.'
                  : 'No DayZ server running on this PC. To also search other computers at home, switch on Settings → Scan home network.'}
            </p>
          ) : (
            <ul ref={glide.ref} {...glide.handlers} className="relative -mx-2">
              {glide.highlight}
              {[...onPc, ...onLan].map((s) => (
                <LocalRow key={s.address} server={s} onPick={() => onQuery(s.address, s.queryPort)} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function LocalRow({ server, onPick }: { server: LocalServer; onPick: () => void }) {
  return (
    <li>
      <button type="button" data-glide onClick={onPick} className="relative flex w-full items-center gap-2 rounded px-2 py-1.5 text-left">
        <span className={`h-2 w-2 shrink-0 rounded-full ${server.answering ? 'bg-good' : 'bg-warn'}`} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{server.name}</span>
          <span className="block truncate font-mono text-[11px] text-muted">
            {server.address}
            {server.answering ? ` · ${server.players}/${server.maxPlayers}${server.map ? ` · ${server.map}` : ''}` : ' · not answering yet'}
          </span>
        </span>
        {server.source === 'lan' ? <Badge>LAN</Badge> : <Badge tone="accent">This PC</Badge>}
        {server.passwordProtected && <Badge tone="warn">Password</Badge>}
      </button>
    </li>
  );
}
