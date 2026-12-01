import { describe, expect, it } from 'vitest';
import { runSpeedTest } from '../src/main/speed-test';

/** A fake server that sends `chunk` bytes per read and advances the clock by `msPerChunk`. */
function fakeFetch(clock: { t: number }, chunk: number, msPerChunk: number, status = 200): typeof fetch {
  return (async (_url: string, init?: RequestInit) => {
    const signal = init?.signal;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (signal?.aborted) return controller.close();
        clock.t += msPerChunk;
        controller.enqueue(new Uint8Array(chunk));
      },
    });
    return new Response(status === 200 ? body : null, { status });
  }) as typeof fetch;
}

describe('runSpeedTest', () => {
  it('measures bytes per second and stops on its own', async () => {
    const clock = { t: 0 };
    // 4 streams x 1 MB every 100 ms of fake time = 40 MB/s in total
    const speed = await runSpeedTest({ url: 'http://test/{bytes}', fetch: fakeFetch(clock, 1_000_000, 25), now: () => clock.t, maxMs: 1_000 });
    expect(speed).not.toBeNull();
    expect(speed! / 1e6).toBeGreaterThan(30);
    expect(speed! / 1e6).toBeLessThan(50);
  });

  it('gives no result when the server refuses', async () => {
    const clock = { t: 0 };
    expect(await runSpeedTest({ url: 'http://test/{bytes}', fetch: fakeFetch(clock, 1000, 10, 503), now: () => clock.t })).toBeNull();
  });
});
