/**
 * A few seconds of download to guess the line speed before the player's first mod download.
 * Cloudflare's public speed-test endpoint sends the requested number of zero bytes; nothing
 * about the player is sent (plain GET, no cookies). Overridable for tests and for our own
 * server later (GAMEHUB_SPEEDTEST_URL, `{bytes}` is replaced by the size).
 */
const DEFAULT_URL = 'https://speed.cloudflare.com/__down?bytes={bytes}';
const STREAM_BYTES = 25_000_000;
/** Steam fetches with several connections at once, so the test does too. */
const STREAMS = 4;
const MAX_MS = 5_000;
const MAX_BYTES = 60_000_000;
/** Below this the result says more about start-up than about the line. */
const MIN_BYTES = 2_000_000;

export interface SpeedTestOptions {
  url?: string;
  fetch?: typeof fetch;
  now?: () => number;
  maxMs?: number;
  maxBytes?: number;
}

/** Bytes per second, or null when the test failed or got too little data to say anything. */
export async function runSpeedTest(options: SpeedTestOptions = {}): Promise<number | null> {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const maxMs = options.maxMs ?? MAX_MS;
  const maxBytes = options.maxBytes ?? MAX_BYTES;
  const url = (options.url ?? process.env['GAMEHUB_SPEEDTEST_URL'] ?? DEFAULT_URL).replace('{bytes}', String(STREAM_BYTES));

  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), maxMs + 1_000);
  let bytes = 0;
  let firstByteAt: number | null = null;
  let lastByteAt = 0;

  async function stream(): Promise<void> {
    const res = await doFetch(url, { signal: stop.signal, headers: { 'Cache-Control': 'no-store' } });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const t = now();
      firstByteAt ??= t;
      lastByteAt = t;
      bytes += value.byteLength;
      if (bytes >= maxBytes || t - firstByteAt >= maxMs) {
        stop.abort();
        return;
      }
    }
  }

  try {
    await Promise.allSettled(Array.from({ length: STREAMS }, () => stream()));
  } finally {
    clearTimeout(timer);
  }
  if (firstByteAt === null || bytes < MIN_BYTES) return null;
  const seconds = (lastByteAt - firstByteAt) / 1000;
  return seconds > 0.2 ? bytes / seconds : null;
}
