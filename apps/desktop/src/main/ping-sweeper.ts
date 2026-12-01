import type log from 'electron-log';
import { icmpPing, pingServers, type IcmpPinger, type PingSource, type PingTarget } from '@gamehub/dayz-core';
import type { BrowseServer, PingSnapshot, PingStatus } from '../shared/ipc';

/** Re-measure at most this often; ping rarely changes within minutes. */
const FRESH_MS = 10 * 60_000;
/** Measured on a home connection: 250 pkt/s lost a third of the answers, 120 pkt/s kept ~87 %. */
const FIRST_PASS_RATE = 120;
const RETRY_RATE = 60;
/** ICMP: 12 echoes in flight stayed within ~5 ms of ping.exe; 48 at once added 20–40 ms. */
const ICMP_CONCURRENCY = 12;
const ICMP_TIMEOUT_MS = 800;
/** For a single ping: how long to wait for ICMP after the A2S answer before showing A2S. */
const ICMP_GRACE_MS = 250;

/**
 * Pings every server in the list in the background.
 *
 * 1. Steam query (A2S) round trip for every server, with a gentler retry pass. Fast and
 *    answered by almost all servers. Servers the user is looking at go first
 *    (prioritize()), the rest by player count.
 * 2. ICMP echo per IP. Servers behind DDoS proxies answer A2S at a nearby edge, which can
 *    show 20 ms for a server on another continent; ICMP reaches the origin, so where it
 *    answers it replaces the A2S value.
 */
export class PingSweeper {
  private readonly pings = new Map<string, number | null>();
  /** Version at which each value last changed, so the UI can fetch only what is new. */
  private readonly changedAt = new Map<string, number>();
  private version = 0;
  private running = false;
  private finishedAt = 0;
  private total = 0;
  /** Targets with a final result in the current run (progress). */
  private done = 0;
  private priority: string[] = [];
  /** While DayZ runs: no sweeps, a running one stops after the packets already out. */
  private paused = false;

  constructor(
    private readonly logger: typeof log,
    private readonly icmp: IcmpPinger,
  ) {}

  start(servers: BrowseServer[]): void {
    if (this.running || this.paused) return;
    const missing = servers.filter((s) => !this.pings.has(s.address));
    if (Date.now() - this.finishedAt < FRESH_MS && missing.length === 0) return;
    void this.run([...servers].sort((a, b) => b.players - a.players));
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  /** Addresses currently visible in the UI; they are measured next. */
  prioritize(addresses: string[]): void {
    this.priority = addresses.slice(0, 300);
  }

  /** Stores a single measurement, e.g. from a manual refresh. */
  set(address: string, ms: number | null): void {
    if (this.pings.get(address) === ms && this.pings.has(address)) return;
    this.pings.set(address, ms);
    this.changedAt.set(address, ++this.version);
  }

  status(): PingStatus {
    return { running: this.running, measured: this.running ? this.done : this.total, total: this.total };
  }

  /** Every value, or with `since` only those that changed after that version. */
  snapshot(since?: number): PingSnapshot {
    const full = since === undefined || since > this.version;
    let pings: Record<string, number | null>;
    if (full) {
      pings = Object.fromEntries(this.pings);
    } else {
      pings = {};
      for (const [address, v] of this.changedAt) if (v > since) pings[address] = this.pings.get(address) ?? null;
    }
    return { ...this.status(), pings, version: this.version, full };
  }

  /**
   * One server, as fast as possible: A2S and ICMP start together. ICMP wins when it
   * answers; if only A2S answers, its value is shown after a short grace period.
   */
  async pingOne(address: string, host: string, queryPort: number): Promise<number | null> {
    const icmp = this.icmp.ping(host, ICMP_TIMEOUT_MS);
    const a2s = pingServers([{ host, queryPort }], { timeoutMs: 1500 }).then((r) => r.get(`${host}:${queryPort}`) ?? null);
    const first = await Promise.race([icmp.then((ms) => ({ src: 'icmp' as const, ms })), a2s.then((ms) => ({ src: 'a2s' as const, ms }))]);
    let ms: number | null;
    if (first.src === 'icmp' && first.ms !== null) {
      ms = first.ms;
    } else {
      const a2sMs = first.src === 'a2s' ? first.ms : await a2s;
      const late = await Promise.race([icmp, new Promise<null>((r) => setTimeout(() => r(null), ICMP_GRACE_MS))]);
      ms = late ?? a2sMs;
    }
    this.set(address, ms);
    return ms;
  }

  private async run(servers: BrowseServer[]): Promise<void> {
    this.running = true;
    this.total = servers.length;
    this.done = 0;
    const started = Date.now();
    const byAddress = new Map(servers.map((s) => [s.address, s]));
    const byQuery = new Map(servers.map((s) => [`${s.host}:${s.queryPort}`, s.address]));
    const answeredNow = new Set<string>();
    const handed = new Set<string>();
    const record = (t: PingTarget, ms: number | null) => {
      const address = byQuery.get(`${t.host}:${t.queryPort}`);
      if (!address) return;
      if (ms !== null) answeredNow.add(address);
      this.done++;
      this.set(address, ms); // old values stay visible until replaced
    };
    const target = (s: BrowseServer): PingTarget => ({ host: s.host, queryPort: s.queryPort });

    // Pull source: visible servers first, then by player count.
    let cursor = 0;
    const source: PingSource = {
      next: () => {
        if (this.paused) return undefined;
        for (const address of this.priority) {
          const s = byAddress.get(address);
          if (s && !handed.has(address)) {
            handed.add(address);
            return target(s);
          }
        }
        while (cursor < servers.length) {
          const s = servers[cursor++]!;
          if (!handed.has(s.address)) {
            handed.add(s.address);
            return target(s);
          }
        }
        return undefined;
      },
    };

    try {
      await pingServers(source, { rate: FIRST_PASS_RATE, timeoutMs: 2000, onResult: (t, ms) => ms !== null && record(t, ms) });
      if (this.paused) {
        this.logger.info('[Ping] sweep stopped: DayZ is running');
        return;
      }
      const retry = servers.filter((s) => !answeredNow.has(s.address)).map(target);
      await pingServers(retry, { rate: RETRY_RATE, timeoutMs: 2500, onResult: record });

      const order = [...this.priority.map((a) => byAddress.get(a)).filter((s): s is BrowseServer => !!s), ...servers];
      const addressesByIp = new Map<string, string[]>();
      for (const s of order) {
        const list = addressesByIp.get(s.host) ?? [];
        if (!list.includes(s.address)) list.push(s.address);
        addressesByIp.set(s.host, list);
      }
      if (this.paused) return;
      let icmpAnswered = 0;
      await icmpPing([...addressesByIp.keys()], {
        concurrency: ICMP_CONCURRENCY,
        timeoutMs: ICMP_TIMEOUT_MS,
        onResult: (ip, ms) => {
          if (ms === null) return;
          icmpAnswered++;
          for (const address of addressesByIp.get(ip) ?? []) this.set(address, ms);
        },
      });
      this.logger.info(
        `[Ping] ${answeredNow.size}/${servers.length} answered A2S, ${icmpAnswered} IPs refined by ICMP, ${Math.round((Date.now() - started) / 1000)} s`,
      );
    } catch (err) {
      this.logger.warn('[Ping] sweep failed:', (err as Error).message);
    } finally {
      this.running = false;
      this.finishedAt = Date.now();
    }
  }
}
