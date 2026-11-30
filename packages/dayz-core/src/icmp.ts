import { execFile, type ChildProcess } from 'node:child_process';
import path from 'node:path';

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/**
 * Round-trip time from one `ping -n 1` reply line, or null when there was no echo reply.
 *
 * Windows translates the output ("time=23ms", "Zeit=23ms", "temps=23 ms", "время=23мс",
 * "时间<1ms"), but a successful reply always ends with an ASCII `TTL=`, and the number
 * right after `=` or `<` before it is the time. "Destination host unreachable" lines have
 * no TTL, so they count as no answer.
 */
export function parsePingOutput(output: string): number | null {
  for (const line of output.split(/\r?\n/)) {
    const m = line.match(/[=<]\s*(\d+)\s*\S{0,3}\s+TTL=\d+/i);
    if (m) return Math.max(1, Number(m[1]));
  }
  return null;
}

/** Windows' own ping.exe by full path, so a ping.exe next to the app or on PATH is never used. */
function pingExe(): string {
  return path.win32.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'PING.EXE');
}

type Runner = (ip: string, timeoutMs: number) => { result: Promise<number | null>; child: ChildProcess | null };

/** Starts one `ping -4 -n 1 -w <timeout> <ip>`. */
const runPing: Runner = (ip, timeoutMs) => {
  let child: ChildProcess | null = null;
  const result = new Promise<number | null>((resolve) => {
    child = execFile(
      pingExe(),
      ['-4', '-n', '1', '-w', String(Math.round(timeoutMs)), ip],
      // ping.exe writes in the console code page; digits and "TTL=" are ASCII in all of them.
      { windowsHide: true, timeout: timeoutMs + 3000, encoding: 'latin1', maxBuffer: 64 * 1024 },
      (_err, stdout) => resolve(parsePingOutput(String(stdout ?? ''))),
    );
  });
  return { result, child };
};

export interface IcmpOptions {
  concurrency?: number;
  timeoutMs?: number;
  onResult?: (ip: string, ms: number | null) => void;
  signal?: AbortSignal;
  /** Test hook: replaces ping.exe. */
  runner?: Runner;
}

const supported = (options: { runner?: Runner }) => process.platform === 'win32' || !!options.runner;

/**
 * ICMP echo round-trip times for IPv4 addresses (Windows only, via the system's ping.exe).
 * Many game servers sit behind DDoS proxies that answer Steam queries at a nearby edge,
 * so A2S timing can look far better than the real connection; ICMP reaches the origin.
 * Hosts that block ICMP come back as null. On other platforms every result is null.
 *
 * Earlier versions ran an encoded PowerShell script for this, which virus scanners flag
 * as suspicious. ping.exe is the ordinary tool for the job and needs no script.
 */
export function icmpPing(ips: string[], options: IcmpOptions = {}): Promise<Map<string, number | null>> {
  const unique = [...new Set(ips.filter((ip) => IPV4.test(ip)))];
  const results = new Map<string, number | null>();
  if (!supported(options) || unique.length === 0) {
    for (const ip of unique) results.set(ip, null);
    return Promise.resolve(results);
  }
  const runner = options.runner ?? runPing;
  // 12 echoes in flight stayed within ~5 ms of a single ping; many more at once inflated the times.
  const concurrency = Math.max(1, options.concurrency ?? 12);
  const timeoutMs = options.timeoutMs ?? 800;
  const running = new Set<ChildProcess>();
  let next = 0;
  let aborted = false;

  return new Promise((resolve) => {
    let active = 0;
    const finishIfDone = () => {
      for (const ip of unique) if (!results.has(ip)) results.set(ip, null);
      resolve(results);
    };
    const startNext = () => {
      while (!aborted && active < concurrency && next < unique.length) {
        const ip = unique[next++]!;
        active++;
        const { result, child } = runner(ip, timeoutMs);
        if (child) running.add(child);
        void result.then((ms) => {
          if (child) running.delete(child);
          active--;
          if (!results.has(ip)) {
            results.set(ip, ms);
            options.onResult?.(ip, ms);
          }
          if (active === 0 && (aborted || next >= unique.length)) finishIfDone();
          else startNext();
        });
      }
    };
    options.signal?.addEventListener(
      'abort',
      () => {
        aborted = true;
        for (const c of running) c.kill();
        if (active === 0) finishIfDone();
      },
      { once: true },
    );
    startNext();
  });
}

/**
 * ICMP pinger for single, interactive measurements (one ping.exe per request, which
 * starts in a few milliseconds). Windows only; elsewhere every ping is null.
 */
export class IcmpPinger {
  private readonly running = new Set<ChildProcess>();

  /** @param runner Test hook: replaces ping.exe. */
  constructor(private readonly runner?: Runner) {}

  ping(ip: string, timeoutMs = 1000): Promise<number | null> {
    if (!supported({ runner: this.runner }) || !IPV4.test(ip)) return Promise.resolve(null);
    const { result, child } = (this.runner ?? runPing)(ip, timeoutMs);
    if (child) this.running.add(child);
    return result.then((ms) => {
      if (child) this.running.delete(child);
      return ms;
    });
  }

  dispose(): void {
    for (const c of this.running) c.kill();
    this.running.clear();
  }
}
