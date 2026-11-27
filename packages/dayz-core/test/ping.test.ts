import dgram from 'node:dgram';
import { describe, expect, it } from 'vitest';
import { pingServers } from '../src/ping.js';

function fakeServer(delayMs: number): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    s.on('message', (_msg, rinfo) => {
      setTimeout(() => s.send(Buffer.from([0xff, 0xff, 0xff, 0xff, 0x41, 1, 2, 3, 4]), rinfo.port, rinfo.address), delayMs);
    });
    s.bind(0, '127.0.0.1', () => resolve({ port: s.address().port, close: () => s.close() }));
  });
}

describe('pingServers', () => {
  it('times answers and reports silent targets as null', async () => {
    const fast = await fakeServer(0);
    const slow = await fakeServer(80);
    const silent = dgram.createSocket('udp4');
    await new Promise<void>((r) => silent.bind(0, '127.0.0.1', () => r()));
    const seen: Array<number | null> = [];
    try {
      const results = await pingServers(
        [
          { host: '127.0.0.1', queryPort: fast.port },
          { host: '127.0.0.1', queryPort: slow.port },
          { host: '127.0.0.1', queryPort: silent.address().port },
        ],
        { timeoutMs: 300, onResult: (_t, ms) => seen.push(ms) },
      );
      expect(results.get(`127.0.0.1:${fast.port}`)).toBeLessThan(50);
      expect(results.get(`127.0.0.1:${slow.port}`)).toBeGreaterThanOrEqual(70);
      expect(results.get(`127.0.0.1:${silent.address().port}`)).toBeNull();
      expect(seen).toHaveLength(3);
    } finally {
      fast.close();
      slow.close();
      silent.close();
    }
  });
});
