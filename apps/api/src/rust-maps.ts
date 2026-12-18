/**
 * Map previews for Rust servers, from RustMaps.com.
 *
 * Every procedural Rust map is defined by its size and seed (the server sends both in its A2S rules).
 * RustMaps renders such a map once and keeps the pictures; this module asks its API (the key stays
 * on this server, never in the app) and hands the app the picture links. Maps RustMaps does not know
 * yet are queued for rendering there, within a daily budget, and the app asks again a little later.
 */

export const RUSTMAPS_API = 'https://api.rustmaps.com/v4';

/** What the app gets for one size + seed. */
export type RustMapPreview =
  | { state: 'ready'; size: number; seed: number; imageUrl: string; thumbnailUrl: string | null; pageUrl: string | null }
  | { state: 'generating'; size: number; seed: number }
  | { state: 'unavailable'; size: number; seed: number };

interface Cached {
  preview: RustMapPreview;
  until: number;
}

export interface RustMapsOptions {
  apiKey: string;
  /** New maps RustMaps may render for us per day (their plan has a monthly cap). */
  generatePerDay?: number;
  fetch?: typeof fetch;
  now?: () => number;
  log?: { warn: (...args: unknown[]) => void };
}

const READY_TTL_MS = 3 * 86_400_000;
const GENERATING_TTL_MS = 30_000;
const UNAVAILABLE_TTL_MS = 6 * 3_600_000;
const ERROR_TTL_MS = 10 * 60_000;
const MAX_CACHED = 20_000;
const TIMEOUT_MS = 8_000;

/** Rust's map sizes (RustMaps renders 1000–6000 m); seeds are positive 32-bit numbers. */
export function validMapRequest(size: number, seed: number): boolean {
  return Number.isInteger(size) && size >= 1000 && size <= 6000 && Number.isInteger(seed) && seed > 0 && seed <= 4_294_967_295;
}

/** Only https pictures from RustMaps are passed on. */
function rustMapsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && (u.hostname === 'rustmaps.com' || u.hostname.endsWith('.rustmaps.com')) ? u.href : null;
  } catch {
    return null;
  }
}

export class RustMaps {
  private readonly cache = new Map<string, Cached>();
  private readonly inflight = new Map<string, Promise<RustMapPreview>>();
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly generatePerDay: number;
  private budget = { day: '', used: 0 };

  constructor(private readonly options: RustMapsOptions) {
    this.fetchFn = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.generatePerDay = options.generatePerDay ?? 40;
  }

  get stats(): { cached: number; generatedToday: number } {
    return { cached: this.cache.size, generatedToday: this.budget.used };
  }

  async preview(size: number, seed: number): Promise<RustMapPreview> {
    const key = `${size}/${seed}`;
    const hit = this.cache.get(key);
    if (hit && hit.until > this.now()) return hit.preview;
    const running = this.inflight.get(key);
    if (running) return running;
    const job = this.lookup(size, seed).finally(() => this.inflight.delete(key));
    this.inflight.set(key, job);
    return job;
  }

  private remember(key: string, preview: RustMapPreview, ttl: number): RustMapPreview {
    if (this.cache.size >= MAX_CACHED) {
      const t = this.now();
      for (const [k, c] of this.cache) if (c.until <= t) this.cache.delete(k);
      if (this.cache.size >= MAX_CACHED) this.cache.delete(this.cache.keys().next().value!);
    }
    this.cache.set(key, { preview, until: this.now() + ttl });
    return preview;
  }

  private async call(path: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
    const res = await this.fetchFn(`${RUSTMAPS_API}${path}`, {
      ...init,
      headers: { 'X-API-Key': this.options.apiKey, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    let body: any = null;
    try {
      body = await res.json();
    } catch {
      // empty or not JSON: the status says enough
    }
    return { status: res.status, body };
  }

  private takeBudget(): boolean {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    if (this.budget.day !== day) this.budget = { day, used: 0 };
    if (this.budget.used >= this.generatePerDay) return false;
    this.budget.used++;
    return true;
  }

  private async lookup(size: number, seed: number): Promise<RustMapPreview> {
    const key = `${size}/${seed}`;
    const generating: RustMapPreview = { state: 'generating', size, seed };
    const unavailable: RustMapPreview = { state: 'unavailable', size, seed };
    try {
      const got = await this.call(`/maps/${size}/${seed}?staging=false`);
      if (got.status === 200) {
        const d = got.body?.data ?? {};
        const imageUrl = rustMapsUrl(d.imageIconUrl) ?? rustMapsUrl(d.imageUrl) ?? rustMapsUrl(d.rawImageUrl);
        if (!imageUrl) return this.remember(key, unavailable, ERROR_TTL_MS);
        return this.remember(key, { state: 'ready', size, seed, imageUrl, thumbnailUrl: rustMapsUrl(d.thumbnailUrl), pageUrl: rustMapsUrl(d.url) }, READY_TTL_MS);
      }
      if (got.status === 409) return this.remember(key, generating, GENERATING_TTL_MS);
      if (got.status !== 404) {
        this.options.log?.warn(`[rustmaps] ${size}/${seed}: HTTP ${got.status}`);
        return this.remember(key, unavailable, ERROR_TTL_MS);
      }
      // RustMaps does not know this map yet: have it rendered, if today's budget allows.
      if (!this.takeBudget()) return this.remember(key, unavailable, ERROR_TTL_MS);
      const made = await this.call('/maps', { method: 'POST', body: JSON.stringify({ size, seed, staging: false }) });
      if (made.status === 200 || made.status === 201 || made.status === 409) return this.remember(key, generating, GENERATING_TTL_MS);
      this.options.log?.warn(`[rustmaps] generate ${size}/${seed}: HTTP ${made.status}`);
      return this.remember(key, unavailable, made.status === 400 ? UNAVAILABLE_TTL_MS : ERROR_TTL_MS);
    } catch (err) {
      this.options.log?.warn(`[rustmaps] ${size}/${seed}:`, (err as Error).message);
      return this.remember(key, unavailable, ERROR_TTL_MS);
    }
  }
}
