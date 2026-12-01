import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const MB = 1024 * 1024;
/** A measurement window is closed and folded into the average after this long. */
const WINDOW_MS = 30_000;
/** Shorter or smaller windows say too little (start-up, a tiny mod) and are dropped. */
const MIN_WINDOW_MS = 10_000;
const MIN_WINDOW_BYTES = 20 * MB;
/** Gaps longer than this between two looks (PC asleep, app frozen) are not counted. */
const MAX_STEP_MS = 5_000;
/** Weight of a new window; earlier downloads keep the rest, so one slow evening does not dominate. */
const NEW_WEIGHT = 0.4;

interface Stored {
  bytesPerSecond: number;
  windows: number;
  updatedAt: number;
}

interface Tested {
  bytesPerSecond: number;
  testedAt: number;
}

interface FileShape extends Partial<Stored> {
  speedTest?: Tested;
}

/** A speed test older than this is repeated (only while no real download was measured). */
const SPEED_TEST_MAX_AGE_MS = 7 * 86_400_000;

export interface SpeedLogger {
  warn(...a: unknown[]): void;
}

/**
 * Remembers how fast Steam really downloads Workshop mods on this PC, measured on the
 * player's own downloads. Used for "about 12 min" estimates before a download starts.
 * Includes Steam's pauses between mods, because the player waits for those too. Until a
 * real download was measured, a quick line speed test (speed-test.ts) stands in.
 */
export class DownloadSpeedMemory {
  private stored: Stored | null = null;
  private tested: Tested | null = null;
  private window = { bytes: 0, ms: 0 };
  private last = new Map<string, number>();
  private lastAt: number | null = null;

  constructor(
    private readonly file: string | null,
    private readonly now: () => number = Date.now,
    private readonly logger?: SpeedLogger,
  ) {
    if (!file) return;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as FileShape;
      if (isSpeed(raw.bytesPerSecond)) {
        this.stored = { bytesPerSecond: raw.bytesPerSecond, windows: Number(raw.windows) || 1, updatedAt: Number(raw.updatedAt) || 0 };
      }
      if (raw.speedTest && isSpeed(raw.speedTest.bytesPerSecond)) {
        this.tested = { bytesPerSecond: raw.speedTest.bytesPerSecond, testedAt: Number(raw.speedTest.testedAt) || 0 };
      }
    } catch {
      // first start, or an unreadable file: no estimate yet
    }
  }

  /**
   * Best known download speed in bytes per second: the average of real Steam downloads, else
   * the quick speed test, else null.
   */
  get bytesPerSecond(): number | null {
    return this.stored?.bytesPerSecond ?? this.tested?.bytesPerSecond ?? null;
  }

  /** Where {@link bytesPerSecond} comes from. */
  get source(): 'downloads' | 'speedtest' | null {
    return this.stored ? 'downloads' : this.tested ? 'speedtest' : null;
  }

  /** A speed test is only worth it while no real download was measured and none ran lately. */
  needsSpeedTest(): boolean {
    if (this.stored) return false;
    return !this.tested || this.now() - this.tested.testedAt > SPEED_TEST_MAX_AGE_MS;
  }

  recordSpeedTest(bytesPerSecond: number): void {
    if (!isSpeed(bytesPerSecond)) return;
    this.tested = { bytesPerSecond, testedAt: this.now() };
    this.save();
  }

  /**
   * One look at the running downloads (bytes done per mod). Only growth of mods that were
   * already seen counts, so a mod Steam had half-fetched before does not look like a burst.
   * An empty list means nothing is downloading.
   */
  observe(downloading: Array<{ workshopId: string; bytesDone: number }>): void {
    const now = this.now();
    if (downloading.length === 0) {
      this.flush();
      this.last.clear();
      this.lastAt = null;
      return;
    }
    const step = this.lastAt === null ? null : now - this.lastAt;
    if (step !== null && step > 0 && step <= MAX_STEP_MS) {
      let bytes = 0;
      for (const d of downloading) {
        const before = this.last.get(d.workshopId);
        if (before !== undefined && d.bytesDone > before) bytes += d.bytesDone - before;
      }
      this.window.bytes += bytes;
      this.window.ms += step;
    }
    this.last = new Map(downloading.map((d) => [d.workshopId, d.bytesDone]));
    this.lastAt = now;
    if (this.window.ms >= WINDOW_MS) this.flush();
  }

  private flush(): void {
    const { bytes, ms } = this.window;
    this.window = { bytes: 0, ms: 0 };
    if (ms < MIN_WINDOW_MS || bytes < MIN_WINDOW_BYTES) return;
    const rate = bytes / (ms / 1000);
    const prev = this.stored;
    this.stored = {
      bytesPerSecond: prev ? prev.bytesPerSecond * (1 - NEW_WEIGHT) + rate * NEW_WEIGHT : rate,
      windows: (prev?.windows ?? 0) + 1,
      updatedAt: this.now(),
    };
    this.save();
  }

  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const data: FileShape = { ...(this.stored ?? {}), ...(this.tested ? { speedTest: this.tested } : {}) };
      writeFileSync(this.file, JSON.stringify(data));
    } catch (err) {
      this.logger?.warn('[DownloadSpeed] could not save:', (err as Error).message);
    }
  }
}

function isSpeed(value: unknown): value is number {
  return typeof value === 'number' && value > 0 && Number.isFinite(value);
}
