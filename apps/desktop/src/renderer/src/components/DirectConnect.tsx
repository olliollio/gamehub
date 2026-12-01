import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { LocalServer } from '../../../shared/ipc';
import { api } from '../lib/api';
import { RefreshCw } from 'lucide-react';
import { Badge, Button, Card, Input, Notice, Spinner, SwitchRow } from './ui';

/** Title line of the boxes on the My servers page. */
export const SECTION_HEAD = 'border-b border-line px-4 py-2.5 font-ui text-[11px] tracking-wider text-muted uppercase';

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
    <>
      <Card>
        <h3 className={SECTION_HEAD}>
          <label htmlFor="address">Direct connect</label>
        </h3>
        <form onSubmit={submit} className="space-y-2 p-4">
          <div className="flex gap-2">
            <Input id="address" placeholder="IP:Port, e.g. 1.2.3.4:2302" value={address} onChange={(e) => setAddress(e.target.value)} />
            <Button type="submit" variant="primary" disabled={loading}>
              {loading ? <Spinner /> : 'Go'}
            </Button>
          </div>
          <p className="font-ui text-[11px] leading-snug text-muted">Paste an address from Discord or a website. Without a port, 2302 is used.</p>
          {error && <Notice tone="bad">{error}</Notice>}
        </form>
      </Card>

      <Card>
        <div className={`${SECTION_HEAD} flex items-center gap-2 py-1.5`}>
          <h3 className="flex-1">{lan ? 'On this PC and network' : 'On this PC'}</h3>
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
        <ul className="px-4 py-2">
          {onPc.map((s) => (
            <LocalRow key={s.address} server={s} onPick={() => onQuery(s.address, s.queryPort)} />
          ))}
          {onPc.length === 0 && <li className="py-1 font-ui text-[13px] text-muted">{scanning ? 'Searching…' : 'No DayZ server running on this PC.'}</li>}
          {onLan.map((s) => (
            <LocalRow key={s.address} server={s} onPick={() => onQuery(s.address, s.queryPort)} />
          ))}
          {lan && onLan.length === 0 && !scanning && <li className="py-1 font-ui text-[13px] text-muted">No server answered on your home network.</li>}
        </ul>
        <div className="border-t border-line px-4 py-3">
          <SwitchRow
            label="Scan home network"
            hint="Finds servers on other computers at home. Their query port must be reachable."
            title="Sends one query per port to your own network. Nothing leaves your network."
            checked={lan}
            onChange={setLan}
          />
        </div>
      </Card>
    </>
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
