import dgram from 'node:dgram';
import { buildRequest } from './a2s.js';

export interface PingTarget {
  host: string;
  /** Query port – A2S answers there, not on the game port. */
  queryPort: number;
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

/**
 * Measures round-trip time to many servers through one UDP socket: an A2S_INFO request
 * goes out to each target at a fixed rate and the first answer (info or challenge) is
 * timed. One round trip, no handshake, so the numbers match what players feel in game.
 */
export function pingServers(targets: PingTarget[], options: PingOptions = {}): Promise<Map<string, number | null>> {
  const rate = options.rate ?? 250;
  const timeoutMs = options.timeoutMs ?? 2000;
  const results = new Map<string, number | null>();
  const sentAt = new Map<string, number>();
  const byKey = new Map(targets.map((t) => [keyOf(t.host, t.queryPort), t]));
  const packet = buildRequest(0x54);

  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let index = 0;
    let sender: NodeJS.Timeout | undefined;
    let finisher: NodeJS.Timeout | undefined;
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      clearInterval(sender);
      clearTimeout(finisher);
      socket.close();
      for (const [key, target] of byKey) {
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
      options.onResult?.(byKey.get(key)!, ms);
      if (results.size === byKey.size) finish();
    });
    options.signal?.addEventListener('abort', finish, { once: true });

    socket.bind(() => {
      if (targets.length === 0) return finish();
      const perTick = Math.max(1, Math.round(rate / 50));
      sender = setInterval(() => {
        for (let i = 0; i < perTick && index < targets.length; i++, index++) {
          const t = targets[index]!;
          sentAt.set(keyOf(t.host, t.queryPort), performance.now());
          socket.send(packet, t.queryPort, t.host);
        }
        if (index >= targets.length) {
          clearInterval(sender);
          finisher = setTimeout(finish, timeoutMs);
        }
      }, 20);
    });
  });
}
