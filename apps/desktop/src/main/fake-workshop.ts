import { UGC_STATE, type UgcClient } from '@gamehub/dayz-core';

/**
 * Development stand-in for Steam's Workshop downloads (GAMEHUB_FAKE_WORKSHOP=1, unpackaged
 * builds only). Lets the download manager be tried and screenshotted without touching the
 * player's real Steam subscriptions. Each requested item "downloads" a few MB per second.
 */
export class FakeWorkshop implements UgcClient {
  private readonly items = new Map<string, { state: number; current: number; total: number; timestamp: number; requested: boolean; lastAt: number; order: number }>();
  private seq = 0;

  constructor(private readonly bytesPerSecond = 6 * 1024 * 1024) {}

  private item(id: bigint) {
    const key = String(id);
    let it = this.items.get(key);
    if (!it) {
      // Deterministic size between 20 and 220 MB, derived from the id.
      const total = (20 + (Number(id % 200n) || 50)) * 1024 * 1024;
      it = { state: 0, current: 0, total, timestamp: 1_700_000_000, requested: false, lastAt: Date.now(), order: 0 };
      this.items.set(key, it);
    }
    return it;
  }

  async subscribe(id: bigint): Promise<void> {
    this.item(id).state |= UGC_STATE.SUBSCRIBED;
  }

  /** Like Steam, a high-priority request pauses the others and goes first. */
  download(id: bigint, highPriority: boolean): boolean {
    const it = this.item(id);
    it.order = highPriority ? -++this.seq : ++this.seq;
    if (!(it.state & UGC_STATE.INSTALLED) || it.state & UGC_STATE.NEEDS_UPDATE || !it.requested) {
      if (!(it.state & UGC_STATE.INSTALLED)) {
        it.requested = true;
        it.state |= UGC_STATE.DOWNLOAD_PENDING;
        it.lastAt = Date.now();
      }
    }
    return true;
  }

  state(id: bigint): number {
    this.advance();
    return this.item(id).state;
  }

  downloadInfo(id: bigint) {
    const it = this.item(id);
    return it.requested || it.current > 0 ? { current: BigInt(Math.floor(it.current)), total: BigInt(it.total) } : null;
  }

  installInfo(id: bigint) {
    const it = this.item(id);
    return it.state & UGC_STATE.INSTALLED ? { folder: '', sizeOnDisk: BigInt(it.total), timestamp: it.timestamp } : null;
  }

  /** Steam fetches one item at a time; the first requested one makes progress. */
  private advance(): void {
    const now = Date.now();
    const active = this.next();
    if (!active) return;
    if (active !== this.current) {
      active.lastAt = now;
      this.current = active;
    }
    const dt = (now - active.lastAt) / 1000;
    active.lastAt = now;
    active.state = (active.state & ~UGC_STATE.DOWNLOAD_PENDING) | UGC_STATE.DOWNLOADING;
    active.current = Math.min(active.total, active.current + dt * this.bytesPerSecond);
    if (active.current >= active.total) {
      active.requested = false;
      active.state = (active.state & ~UGC_STATE.DOWNLOADING) | UGC_STATE.INSTALLED;
      active.timestamp += 1;
    }
  }

  private current: unknown = null;

  private next() {
    return [...this.items.values()].filter((i) => i.requested).sort((a, b) => a.order - b.order)[0];
  }
}
