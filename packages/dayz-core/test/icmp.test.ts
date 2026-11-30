import { describe, expect, it } from 'vitest';
import { IcmpPinger, icmpPing, parsePingOutput } from '../src/icmp.js';

describe('parsePingOutput', () => {
  it('reads the time from translated Windows ping output', () => {
    expect(parsePingOutput('Reply from 1.2.3.4: bytes=32 time=23ms TTL=55')).toBe(23);
    expect(parsePingOutput('Antwort von 1.2.3.4: Bytes=32 Zeit=41ms TTL=118')).toBe(41);
    expect(parsePingOutput('Antwort von 192.168.0.1: Bytes=32 Zeit<1ms TTL=64')).toBe(1);
    expect(parsePingOutput('Réponse de 1.2.3.4 : octets=32 temps=17 ms TTL=56')).toBe(17);
    expect(parsePingOutput('Ответ от 1.2.3.4: число байт=32 время=88мс TTL=50')).toBe(88);
    expect(parsePingOutput('来自 1.2.3.4 的回复: 字节=32 时间=120ms TTL=49')).toBe(120);
  });

  it('reads a full multi-line answer', () => {
    const out = [
      '',
      'Ping wird ausgeführt für 1.2.3.4 mit 32 Bytes Daten:',
      'Antwort von 1.2.3.4: Bytes=32 Zeit=33ms TTL=57',
      '',
      'Ping-Statistik für 1.2.3.4:',
      '    Pakete: Gesendet = 1, Empfangen = 1, Verloren = 0',
      'Ca. Zeitangaben in Millisek.:',
      '    Minimum = 33ms, Maximum = 33ms, Mittelwert = 33ms',
    ].join('\r\n');
    expect(parsePingOutput(out)).toBe(33);
  });

  it('treats timeouts and unreachable replies as no answer', () => {
    expect(parsePingOutput('Request timed out.')).toBeNull();
    expect(parsePingOutput('Zeitüberschreitung der Anforderung.')).toBeNull();
    expect(parsePingOutput('Reply from 10.0.0.1: Destination host unreachable.')).toBeNull();
    expect(parsePingOutput('')).toBeNull();
  });
});

describe('icmpPing', () => {
  it('pings each valid IP once, at most `concurrency` at a time', async () => {
    let inFlight = 0;
    let peak = 0;
    const asked: string[] = [];
    const runner = (ip: string) => {
      asked.push(ip);
      inFlight++;
      peak = Math.max(peak, inFlight);
      const result = new Promise<number | null>((r) =>
        setTimeout(() => {
          inFlight--;
          r(ip.endsWith('.9') ? null : 10);
        }, 5),
      );
      return { result, child: null };
    };
    const seen: Array<[string, number | null]> = [];
    const ips = ['1.1.1.1', '1.1.1.2', '1.1.1.3', '1.1.1.9', '1.1.1.1', 'not-an-ip', '1.1.1.5'];
    const results = await icmpPing(ips, { concurrency: 2, runner, onResult: (ip, ms) => seen.push([ip, ms]) });
    expect(asked.sort()).toEqual(['1.1.1.1', '1.1.1.2', '1.1.1.3', '1.1.1.5', '1.1.1.9']);
    expect(peak).toBe(2);
    expect(results.get('1.1.1.1')).toBe(10);
    expect(results.get('1.1.1.9')).toBeNull();
    expect(results.has('not-an-ip')).toBe(false);
    expect(seen).toHaveLength(5);
  });

  it('stops starting new pings after abort', async () => {
    const ctrl = new AbortController();
    let started = 0;
    const runner = () => {
      started++;
      if (started === 2) ctrl.abort();
      return { result: new Promise<number | null>((r) => setTimeout(() => r(5), 5)), child: null };
    };
    const results = await icmpPing(['1.1.1.1', '1.1.1.2', '1.1.1.3', '1.1.1.4'], { concurrency: 1, runner, signal: ctrl.signal });
    expect(started).toBe(2);
    expect(results.size).toBe(4);
    expect(results.get('1.1.1.4')).toBeNull();
  });

  it.runIf(process.platform === 'win32')('measures loopback with the real ping.exe', async () => {
    const results = await icmpPing(['127.0.0.1'], { timeoutMs: 1000 });
    expect(results.get('127.0.0.1')).toBeGreaterThanOrEqual(1);
  });

  it('returns null for everything off Windows without a runner', async () => {
    if (process.platform === 'win32') return;
    const results = await icmpPing(['1.1.1.1']);
    expect(results.get('1.1.1.1')).toBeNull();
  });
});

describe('IcmpPinger', () => {
  it('passes the timeout through and returns the time', async () => {
    const calls: Array<[string, number]> = [];
    const pinger = new IcmpPinger((ip, t) => {
      calls.push([ip, t]);
      return { result: Promise.resolve(12), child: null };
    });
    expect(await pinger.ping('8.8.8.8', 700)).toBe(12);
    expect(await pinger.ping('nope', 700)).toBeNull();
    expect(calls).toEqual([['8.8.8.8', 700]]);
  });
});
