import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { LocalServer } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Badge, Button, Card, Input, Notice, Spinner } from './ui';

/**
 * Direct Connect: join by address, or pick a DayZ server running on this PC or (after
 * "Scan network") on another computer at home. Picking one opens it like any other server,
 * so its mods are checked and downloaded before the join.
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
  const [lan, setLan] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);

  const discover = useCallback(async (includeLan: boolean) => {
    setScanning(true);
    try {
      setServers(await api.discoverLocalServers(includeLan));
      setCheckedAt(Date.now());
    } finally {
      setScanning(false);
    }
  }, []);

  // This PC is always checked; the network only after the player asks for it.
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
    <Card className="p-4">
      <form onSubmit={submit} className="space-y-2">
        <label className="text-xs uppercase tracking-wide text-muted" htmlFor="address">
          Direct connect
        </label>
        <div className="flex gap-2">
          <Input id="address" placeholder="IP:Port, e.g. 1.2.3.4:2302" value={address} onChange={(e) => setAddress(e.target.value)} />
          <Button type="submit" variant="primary" disabled={loading}>
            {loading ? <Spinner /> : 'Go'}
          </Button>
        </div>
        <p className="text-xs text-muted">Paste an address from Discord or a website. Without a port, 2302 is used.</p>
      </form>
      {error && (
        <div className="mt-3">
          <Notice tone="bad">{error}</Notice>
        </div>
      )}

      <div className="mt-4 flex items-center gap-2">
        <h3 className="flex-1 text-xs uppercase tracking-wide text-muted">On this PC{lan ? ' and network' : ''}</h3>
        {scanning ? (
          <Spinner />
        ) : (
          <button type="button" className="text-xs text-muted hover:text-ink" onClick={() => discover(lan)} title={checkedAt ? `Checked ${new Date(checkedAt).toLocaleTimeString()}` : undefined}>
            Refresh
          </button>
        )}
      </div>
      <ul className="mt-1">
        {onPc.map((s) => (
          <LocalRow key={s.address} server={s} onPick={() => onQuery(s.address, s.queryPort)} />
        ))}
        {onPc.length === 0 && !scanning && <li className="py-1 text-sm text-muted">No DayZ server running on this PC.</li>}
        {onLan.map((s) => (
          <LocalRow key={s.address} server={s} onPick={() => onQuery(s.address, s.queryPort)} />
        ))}
        {lan && onLan.length === 0 && !scanning && <li className="py-1 text-sm text-muted">No server answered on your home network.</li>}
      </ul>
      <label className="mt-2 flex cursor-pointer items-start gap-2 text-sm" title="Sends one query per port to your own network. Nothing leaves your network.">
        <input type="checkbox" className="mt-1" checked={lan} onChange={(e) => setLan(e.target.checked)} />
        <span>
          Scan home network
          <span className="block text-xs text-muted">Finds servers on other computers at home. Their query port must be reachable.</span>
        </span>
      </label>
    </Card>
  );
}

function LocalRow({ server, onPick }: { server: LocalServer; onPick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onPick} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-panel-2">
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
