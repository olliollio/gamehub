import { describe, expect, it } from 'vitest';
import { RustMaps, validMapRequest } from '../src/rust-maps.js';

type Reply = { status: number; body?: unknown };

/** Fake RustMaps API: answers in order, records what was asked. */
function fakeFetch(replies: Reply[]) {
  const calls: Array<{ url: string; method: string; key: string | null; body: unknown }> = [];
  const fn = (async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    calls.push({ url, method: init.method ?? 'GET', key: headers.get('x-api-key'), body: init.body ? JSON.parse(String(init.body)) : null });
    const r = replies.shift() ?? { status: 500 };
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const READY = {
  meta: { status: 'Success', statusCode: 200 },
  data: {
    url: 'https://rustmaps.com/map/4250_123',
    imageUrl: 'https://content.rustmaps.com/maps/x/map.png',
    imageIconUrl: 'https://content.rustmaps.com/maps/x/map_icons.png',
    thumbnailUrl: 'https://content.rustmaps.com/maps/x/thumbnail.webp',
  },
};

describe('rust map previews', () => {
  it('checks size and seed', () => {
    expect(validMapRequest(4250, 123)).toBe(true);
    expect(validMapRequest(999, 123)).toBe(false);
    expect(validMapRequest(6001, 123)).toBe(false);
    expect(validMapRequest(4250, 0)).toBe(false);
    expect(validMapRequest(4250, 1.5)).toBe(false);
    expect(validMapRequest(Number.NaN, 1)).toBe(false);
  });

  it('passes on a known map and caches it', async () => {
    const { fn, calls } = fakeFetch([{ status: 200, body: READY }]);
    const maps = new RustMaps({ apiKey: 'k', fetch: fn });
    const a = await maps.preview(4250, 123);
    expect(a).toEqual({
      state: 'ready',
      size: 4250,
      seed: 123,
      imageUrl: READY.data.imageIconUrl,
      thumbnailUrl: READY.data.thumbnailUrl,
      pageUrl: READY.data.url,
    });
    expect(calls[0]).toMatchObject({ url: 'https://api.rustmaps.com/v4/maps/4250/123?staging=false', key: 'k' });
    await maps.preview(4250, 123);
    expect(calls).toHaveLength(1);
  });

  it('has an unknown map rendered, within the daily budget', async () => {
    const { fn, calls } = fakeFetch([{ status: 404 }, { status: 201, body: { data: { mapId: 'x' } } }, { status: 404 }]);
    let t = 0;
    const maps = new RustMaps({ apiKey: 'k', fetch: fn, generatePerDay: 1, now: () => t });
    expect((await maps.preview(3500, 7)).state).toBe('generating');
    expect(calls[1]).toMatchObject({ url: 'https://api.rustmaps.com/v4/maps', method: 'POST', body: { size: 3500, seed: 7, staging: false } });
    // the budget is used up: the next unknown map is not sent for rendering
    t = 60_000;
    expect((await maps.preview(3500, 8)).state).toBe('unavailable');
    expect(calls).toHaveLength(3);
  });

  it('drops picture links that are not RustMaps https links', async () => {
    const bad = { data: { imageUrl: 'http://content.rustmaps.com/a.png', imageIconUrl: 'https://evil.example/a.png', rawImageUrl: 'javascript:alert(1)' } };
    const { fn } = fakeFetch([{ status: 200, body: bad }]);
    const maps = new RustMaps({ apiKey: 'k', fetch: fn });
    expect((await maps.preview(4000, 1)).state).toBe('unavailable');
  });

  it('asks once for parallel requests and survives network errors', async () => {
    let n = 0;
    const fn = (async () => {
      n++;
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const maps = new RustMaps({ apiKey: 'k', fetch: fn });
    const [a, b] = await Promise.all([maps.preview(4000, 2), maps.preview(4000, 2)]);
    expect(a.state).toBe('unavailable');
    expect(b).toBe(a);
    expect(n).toBe(1);
  });
});
