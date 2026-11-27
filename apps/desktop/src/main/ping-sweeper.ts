import type log from 'electron-log';
import { icmpPing, pingServers, type PingTarget } from '@gamehub/dayz-core';
import type { BrowseServer, PingSnapshot } from '../shared/ipc';

/** Re-measure at most this often; ping rarely changes within minutes. */
const FRESH_MS = 10 * 60_000;
/** Measured on a home connection: 250 pkt/s lost a third of the answers, 120 pkt/s kept ~87 %. */
const FIRST_PASS_RATE = 120;
const RETRY_RATE = 60;
/** ICMP: 12 echoes in flight stayed within ~5 ms of ping.exe; 48 at once added 20–40 ms. */
const ICMP_CONCURRENCY = 12;
const ICMP_TIMEOUT_MS = 800;

/**
 * Pings every server in the list in the background, most populated first.
 *
 * 1. Steam query (A2S) round trip for every server, with a gentler retry pass. Fast and
 *    answered by almost all servers.
 * 2. ICMP echo per IP. Servers behind DDoS proxies answer A2S at a nearby edge, which can
 *    show 20 ms for a server on another continent; ICMP reaches the origin, so where it
 *    answers it replaces the A2S value. Results are read with snapshot().
 */
export class PingSweeper {
  private readonly pings = new Map<string, number | null>();
  private running = false;
  private finishedAt = 0;
  private total = 0;
  /** Targets with a final result in the current run (progress). */
  private done = 0;

  constructor(private readonly logger: typeof log) {}

  start(servers: BrowseServer[]): void {
    if (this.running) return;
    const missing = servers.filter((s) => !this.pings.has(s.address));
    if (Date.now() - this.finishedAt < FRESH_MS && missing.length === 0) return;
    void this.run([...servers].sort((a, b) => b.players - a.players));
  }

  snapshot(): PingSnapshot {
    return {
      pings: Object.fromEntries(this.pings),
      running: this.running,
      measured: this.running ? this.done : this.total,
      total: this.total,
    };
  }

  private async run(servers: BrowseServer[]): Promise<void> {
    this.running = true;
    this.total = servers.length;
    this.done = 0;
    // Old values stay visible until this run replaces them.
    const answeredNow = new Set<string>();
    const started = Date.now();
    const byQuery = new Map(servers.map((s) => [`${s.host}:${s.queryPort}`, s.address]));
    const targets: PingTarget[] = servers.map((s) => ({ host: s.host, queryPort: s.queryPort }));
    const record = (t: PingTarget, ms: number | null) => {
      const address = byQuery.get(`${t.host}:${t.queryPort}`);
      if (!address) return;
      if (ms !== null) answeredNow.add(address);
      this.done++;
      this.pings.set(address, ms);
    };
    try {
      await pingServers(targets, { rate: FIRST_PASS_RATE, timeoutMs: 2000, onResult: (t, ms) => ms !== null && record(t, ms) });
      const retry = targets.filter((t) => !answeredNow.has(byQuery.get(`${t.host}:${t.queryPort}`)!));
      await pingServers(retry, { rate: RETRY_RATE, timeoutMs: 2500, onResult: record });
      const answered = answeredNow.size;
      // Pass 2: refine with ICMP where hosts answer it.
      const addressesByIp = new Map<string, string[]>();
      for (const s of servers) addressesByIp.set(s.host, [...(addressesByIp.get(s.host) ?? []), s.address]);
      let icmpAnswered = 0;
      await icmpPing([...addressesByIp.keys()], {
        concurrency: ICMP_CONCURRENCY,
        timeoutMs: ICMP_TIMEOUT_MS,
        onResult: (ip, ms) => {
          if (ms === null) return;
          icmpAnswered++;
          for (const address of addressesByIp.get(ip) ?? []) this.pings.set(address, ms);
        },
      });
      this.logger.info(`[Ping] ${answered}/${servers.length} answered A2S, ${icmpAnswered} IPs refined by ICMP, ${Math.round((Date.now() - started) / 1000)} s`);
    } catch (err) {
      this.logger.warn('[Ping] sweep failed:', (err as Error).message);
    } finally {
      this.running = false;
      this.finishedAt = Date.now();
    }
  }
}
