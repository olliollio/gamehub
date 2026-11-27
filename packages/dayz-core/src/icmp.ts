import { spawn } from 'node:child_process';

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/**
 * PowerShell script: reads IPs from stdin, pings them with .NET's Ping class and prints
 * `ip ms` (or `ip -`) per line as results come in. It keeps a sliding window of at most
 * `concurrency` echoes in flight: firing many at once inflated the measured times on a
 * home connection by 20–40 ms.
 */
function script(concurrency: number, timeoutMs: number): string {
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    "$hosts = [Console]::In.ReadToEnd() -split '\\r?\\n' | Where-Object { $_ -match '\\S' } | ForEach-Object { $_.Trim() }",
    '$pending = New-Object System.Collections.ArrayList',
    '$next = 0',
    'while ($next -lt $hosts.Count -or $pending.Count -gt 0) {',
    `  while ($next -lt $hosts.Count -and $pending.Count -lt ${concurrency}) {`,
    '    $h = $hosts[$next]; $next++',
    `    [void]$pending.Add([pscustomobject]@{ h = $h; t = (New-Object System.Net.NetworkInformation.Ping).SendPingAsync($h, ${timeoutMs}) })`,
    '  }',
    '  $tasks = [System.Threading.Tasks.Task[]]@($pending | ForEach-Object { $_.t })',
    '  $i = [System.Threading.Tasks.Task]::WaitAny($tasks)',
    '  $done = $pending[$i]; $pending.RemoveAt($i)',
    "  try { $r = $done.t.Result; if ($r.Status -eq 'Success') { [Console]::Out.WriteLine(\"$($done.h) $($r.RoundtripTime)\") } else { [Console]::Out.WriteLine(\"$($done.h) -\") } }",
    '  catch { [Console]::Out.WriteLine("$($done.h) -") }',
    '  [Console]::Out.Flush()',
    '}',
  ].join('\n');
}

export interface IcmpOptions {
  concurrency?: number;
  timeoutMs?: number;
  onResult?: (ip: string, ms: number | null) => void;
  signal?: AbortSignal;
}

/**
 * ICMP echo round-trip times for IPv4 addresses (Windows only, via PowerShell/.NET).
 * Many game servers sit behind DDoS proxies that answer Steam queries at a nearby edge,
 * so A2S timing can look far better than the real connection; ICMP reaches the origin.
 * Hosts that block ICMP come back as null. On other platforms every result is null.
 */
export function icmpPing(ips: string[], options: IcmpOptions = {}): Promise<Map<string, number | null>> {
  const unique = [...new Set(ips.filter((ip) => IPV4.test(ip)))];
  const wanted = new Set(unique);
  const results = new Map<string, number | null>();
  if (process.platform !== 'win32' || unique.length === 0) {
    for (const ip of unique) results.set(ip, null);
    return Promise.resolve(results);
  }
  const encoded = Buffer.from(script(options.concurrency ?? 12, options.timeoutMs ?? 800), 'utf16le').toString('base64');

  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let buffer = '';
    const handleLine = (line: string) => {
      const m = line.trim().match(/^(\S+)\s+(\d+|-)$/);
      if (!m || !wanted.has(m[1]!) || results.has(m[1]!)) return;
      const ms = m[2] === '-' ? null : Math.max(1, Number(m[2]));
      results.set(m[1]!, ms);
      options.onResult?.(m[1]!, ms);
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      lines.forEach(handleLine);
    });
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (buffer) handleLine(buffer);
      for (const ip of unique) if (!results.has(ip)) results.set(ip, null);
      resolve(results);
    };
    child.on('close', finish);
    child.on('error', finish);
    options.signal?.addEventListener('abort', () => child.kill(), { once: true });
    child.stdin.end(unique.join('\n'));
  });
}

/** Script for the long-lived worker: one `ip timeoutMs` request per stdin line, one answer line each. */
const WORKER_SCRIPT = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  'while ($null -ne ($line = [Console]::In.ReadLine())) {',
  "  $parts = $line.Trim() -split ' '",
  '  if ($parts.Count -lt 2) { continue }',
  "  try { $r = (New-Object System.Net.NetworkInformation.Ping).Send($parts[0], [int]$parts[1]); if ($r.Status -eq 'Success') { [Console]::Out.WriteLine(\"$($parts[0]) $($r.RoundtripTime)\") } else { [Console]::Out.WriteLine(\"$($parts[0]) -\") } }",
  '  catch { [Console]::Out.WriteLine("$($parts[0]) -") }',
  '  [Console]::Out.Flush()',
  '}',
].join('\n');

/**
 * Persistent ICMP pinger for single, interactive measurements. Starting PowerShell costs
 * about a second, so the process is started once and kept; each request then takes one
 * round trip. Requests are answered in order. Windows only; elsewhere every ping is null.
 */
export class IcmpPinger {
  private child: ReturnType<typeof spawn> | null = null;
  private buffer = '';
  private readonly queue: Array<{ ip: string; resolve: (ms: number | null) => void; timer: NodeJS.Timeout }> = [];

  ping(ip: string, timeoutMs = 1000): Promise<number | null> {
    if (process.platform !== 'win32' || !IPV4.test(ip)) return Promise.resolve(null);
    const child = this.ensure();
    return new Promise((resolve) => {
      // Safety net in case the worker stalls: give up a little after the ICMP timeout.
      const timer = setTimeout(() => this.settle(ip, null), timeoutMs + 1500);
      this.queue.push({ ip, resolve, timer });
      child.stdin?.write(`${ip} ${Math.round(timeoutMs)}\n`);
    });
  }

  /** Starts the worker ahead of the first request. */
  warmUp(): void {
    if (process.platform === 'win32') this.ensure();
  }

  dispose(): void {
    this.child?.kill();
    this.child = null;
    for (const q of this.queue.splice(0)) {
      clearTimeout(q.timer);
      q.resolve(null);
    }
  }

  private ensure() {
    if (this.child) return this.child;
    const encoded = Buffer.from(WORKER_SCRIPT, 'utf16le').toString('base64');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      this.buffer += chunk;
      const lines = this.buffer.split(/\r?\n/);
      this.buffer = lines.pop() ?? '';
      for (const line of lines) {
        const m = line.trim().match(/^(\S+)\s+(\d+|-)$/);
        if (m) this.settle(m[1]!, m[2] === '-' ? null : Math.max(1, Number(m[2])));
      }
    });
    child.on('exit', () => {
      if (this.child === child) this.child = null;
      for (const q of this.queue.splice(0)) {
        clearTimeout(q.timer);
        q.resolve(null);
      }
    });
    this.child = child;
    return child;
  }

  private settle(ip: string, ms: number | null): void {
    const i = this.queue.findIndex((q) => q.ip === ip);
    if (i === -1) return;
    const [q] = this.queue.splice(i, 1);
    clearTimeout(q!.timer);
    q!.resolve(ms);
  }
}
