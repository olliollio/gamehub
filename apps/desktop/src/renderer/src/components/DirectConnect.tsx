import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { GameId, LocalServer, ServerDetails } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Play, RefreshCw } from 'lucide-react';
import { Badge, Button, Input, Notice, Spinner } from './ui';
import { getScanLan } from '../lib/prefs';
import { useHoverGlide } from './HoverGlide';
import { locale, t } from '../lib/i18n';
import { DOTS, useStreamerMode } from '../lib/streamer-mode';
import { ServerAddress, ServerName } from './StreamerMode';
import { Turn } from './Turn';

const HEAD = 'font-ui text-[11px] tracking-wider text-muted uppercase';

/**
 * "Direct connect" tab on Browse: join by address. Below it, DayZ servers running on this PC
 * (or, with "Scan home network" on in Settings, on another computer at home). Picking one opens
 * it in the details column like any other server, so its mods are checked before the join.
 * Rust, 7 Days to Die and Project Zomboid have the address field only (2026-12-21).
 */
const EXAMPLE_PORT: Partial<Record<GameId, number>> = {
  rust: 28015,
  '7dtd': 26900,
  pz: 16261,
};

export function DirectConnect({
  game = 'dayz',
  loading,
  error,
  onQuery,
  found,
  onJoin,
}: {
  game?: GameId;
  loading: boolean;
  error: string | null;
  onQuery: (address: string, queryPort?: number) => void;
  /** Server this tab opened in the details column, while it is still open there. */
  found: ServerDetails | null;
  /** Join `found`, the same as its Join button in the details column (mods download first). */
  onJoin: () => void;
}) {
  const [address, setAddress] = useState('');
  const streamer = useStreamerMode();
  const [servers, setServers] = useState<LocalServer[]>([]);
  const [scanning, setScanning] = useState(false);
  const dayz = game === 'dayz';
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
    if (dayz) void discover(lan);
  }, [discover, lan, dayz]);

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
            {t('Server address')}
          </label>
          <div className="flex gap-2">
            <Input
              id="address"
              autoFocus
              // No suggestions from earlier entries, least of all on a stream.
              autoComplete="off"
              className={streamer.on && address ? DOTS : ''}
              placeholder={
                dayz
                  ? t('IP:Port, e.g. 1.2.3.4:2302')
                  : t('IP:Port, e.g. {example}', {
                      example: `1.2.3.4:${EXAMPLE_PORT[game] ?? 27015}`,
                    })
              }
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
            <Button type="submit" variant="primary" disabled={loading}>
              {loading ? <Spinner /> : t('Go')}
            </Button>
          </div>
          <p className="font-ui text-[11px] leading-snug text-muted">
            {dayz
              ? t('Join a server that is not in the list, e.g. one whose address was posted on Discord. Without a port, 2302 is used. The query port (e.g. 27016) works too.')
              : t('Join a server that is not in the list, e.g. one whose address was posted on Discord.')}
          </p>
          {error && <Notice tone="bad">{streamer.error(error)}</Notice>}
          {found && !loading && !error && <FoundServer server={found} onJoin={onJoin} />}
        </form>

        {dayz && (
          <section className="space-y-2">
            <div className="flex items-center gap-2">
              <h3 className={`flex-1 ${HEAD}`}>{lan ? t('On this PC and at home') : t('Running on this PC')}</h3>
              <button
                type="button"
                onClick={() => discover(lan)}
                disabled={scanning}
                title={
                  scanning
                    ? t('Searching…')
                    : checkedAt
                      ? t('Search again (last checked {time})', {
                          time: new Date(checkedAt).toLocaleTimeString(locale()),
                        })
                      : t('Search again')
                }
                aria-label={t('Search again')}
                className="flex size-7 items-center justify-center cut-button text-muted transition-colors hover:bg-panel-2 hover:text-ink disabled:cursor-default"
              >
                <Turn on={scanning}>
                  <RefreshCw className="size-3.5" aria-hidden />
                </Turn>
              </button>
            </div>
            {servers.length === 0 ? (
              <p className="font-ui text-[11px] leading-snug text-muted">
                {scanning
                  ? t('Searching…')
                  : lan
                    ? t('No DayZ server found on this PC or at home.')
                    : t('No DayZ server running on this PC. To also search other computers at home, switch on Settings → Scan home network.')}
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
        )}
      </div>
    </div>
  );
}

/** The server "Go" found, with a Join button right where the player looks (Olli, 2026-12-04). */
function FoundServer({ server, onJoin }: { server: ServerDetails; onJoin: () => void }) {
  const missing = server.mods.filter((m) => m.status !== 'installed').length;
  const streamer = useStreamerMode();
  return (
    <div className="mt-3 flex items-center gap-3 cut-button border border-line bg-panel-2 px-3 py-2.5">
      <span className="h-2 w-2 shrink-0 rounded-full bg-good" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm" title={streamer.name(server.name)}>
          <ServerName real={server.name} />
        </span>
        <span className="block truncate font-mono text-[11px] text-muted">
          <ServerAddress real={`${server.host}:${server.port}`} /> · {server.players}/{server.maxPlayers}
          {server.map ? ` · ${server.map}` : ''}
          {missing > 0 ? ` · ${t('{n} mods missing', { n: missing })}` : ''}
        </span>
      </span>
      {server.passwordProtected && <Badge tone="warn">{t('Password')}</Badge>}
      {/* Same words as the details column's main button: missing mods download first. */}
      <Button type="button" variant="primary" onClick={onJoin}>
        <Play className="size-4" aria-hidden />
        {missing > 0 ? t('Download & join') : t('Join server')}
      </Button>
    </div>
  );
}

function LocalRow({ server, onPick }: { server: LocalServer; onPick: () => void }) {
  const streamer = useStreamerMode();
  return (
    <li>
      <button type="button" data-glide onClick={onPick} className="relative flex w-full items-center gap-2 rounded px-2 py-1.5 text-left">
        <span className={`h-2 w-2 shrink-0 rounded-full ${server.answering ? 'bg-good' : 'bg-warn'}`} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm"><ServerName real={server.name} /></span>
          <span className="block truncate font-mono text-[11px] text-muted">
            <ServerAddress real={server.address} />
            {server.answering ? ` · ${server.players}/${server.maxPlayers}${server.map ? ` · ${server.map}` : ''}` : ` · ${t('not answering yet')}`}
          </span>
        </span>
        {server.source === 'lan' ? <Badge>LAN</Badge> : <Badge tone="accent">{t('This PC')}</Badge>}
        {server.passwordProtected && <Badge tone="warn">{t('Password')}</Badge>}
      </button>
    </li>
  );
}
