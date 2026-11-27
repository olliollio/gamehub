import dgram from 'node:dgram';
import { buildRequest } from './a2s.js';

export interface PingTarget {
  host: string;
  /** Query port – A2S answers there, not on the game port. */
  queryPort: number;
}

/** Pull-based target supply, so callers can re-prioritise while a sweep is running. */
export interface PingSource {
  next(): PingTarget | undefined;
}

export interface PingOptions {
  /** Packets per second; keeps home routers from dropping a burst of thousands of UDP packets. */
  rate?: number;
  /** How long to wait for an answer after the last packet was sent. */
  timeoutMs?: number;
  /** Called for every answer as it arrives (ms) and for every target that timed out (null) at the end. */
  onResult?: (target: PingTarget, ms: number | null) => void;
  signal?: AbortSignal;
}

const keyOf = (host: string, port: number) => `${host}:${port}`;

function toSource(targets: PingTarget[] | PingSource): PingSource {
  if (!Array.isArray(targets)) return targets;
  let i = 0;
  return { next: () => targets[i++] };
}

/**
 * Measures round-trip time to many servers through one UDP socket: an A2S_INFO request
 * goes out to each target at a fixed rate and the first answer (info or challenge) is
 * timed. One round trip, no handshake.
 */
export function pingServers(targets: PingTarget[] | PingSource, options: PingOptions = {}): Promise<Map<string, number | null>> {
  const rate = options.rate ?? 250;
  const timeoutMs = options.timeoutMs ?? 2000;
  const source = toSource(targets);
  const results = new Map<string, number | null>();
  const sentAt = new Map<string, number>();
  const sent = new Map<string, PingTarget>();
  const packet = buildRequest(0x54);

  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let sender: NodeJS.Timeout | undefined;
    let finisher: NodeJS.Timeout | undefined;
    let exhausted = false;
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      clearInterval(sender);
      clearTimeout(finisher);
      socket.close();
      for (const [key, target] of sent) {
        if (!results.has(key)) {
          results.set(key, null);
          options.onResult?.(target, null);
        }
      }
      resolve(results);
    };

    socket.on('error', finish);
    socket.on('message', (msg, remote) => {
      const key = keyOf(remote.address, remote.port);
      const start = sentAt.get(key);
      if (start === undefined || results.has(key) || msg.length < 5 || msg.readInt32LE(0) !== -1) return;
      const ms = Math.max(1, Math.round(performance.now() - start));
      results.set(key, ms);
      options.onResult?.(sent.get(key)!, ms);
      if (exhausted && results.size === sent.size) finish();
    });
    options.signal?.addEventListener('abort', finish, { once: true });

    const sendOne = (): boolean => {
      const t = source.next();
      if (!t) return false;
      const key = keyOf(t.host, t.queryPort);
      if (sent.has(key)) return true;
      sent.set(key, t);
      sentAt.set(key, performance.now());
      socket.send(packet, t.queryPort, t.host);
      return true;
    };

    socket.bind(() => {
      const perTick = Math.max(1, Math.round(rate / 50));
      const tick = () => {
        for (let i = 0; i < perTick; i++) {
          if (!sendOne()) {
            exhausted = true;
            clearInterval(sender);
            if (sent.size === 0 || results.size === sent.size) return finish();
            finisher = setTimeout(finish, timeoutMs);
            return;
          }
        }
      };
      tick();
      if (!exhausted) sender = setInterval(tick, 20);
    });
  });
}
