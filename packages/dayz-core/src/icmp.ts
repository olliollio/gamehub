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
