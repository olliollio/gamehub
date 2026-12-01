import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DownloadSpeedMemory } from '../src/main/download-speed';

const MB = 1024 * 1024;

/** Simulates Steam downloading the given mods at `mbPerSecond`, one look per second. */
function download(memory: DownloadSpeedMemory, clock: { t: number }, seconds: number, mbPerSecond: number, start: Record<string, number> = { a: 0 }) {
  const bytes = { ...start };
  for (let s = 0; s <= seconds; s++) {
    memory.observe(Object.entries(bytes).map(([workshopId, bytesDone]) => ({ workshopId, bytesDone })));
    for (const id of Object.keys(bytes)) bytes[id]! += (mbPerSecond * MB) / Object.keys(bytes).length;
    clock.t += 1000;
  }
  memory.observe([]);
}

describe('DownloadSpeedMemory', () => {
  it('knows nothing before the first download', () => {
    expect(new DownloadSpeedMemory(null).bytesPerSecond).toBeNull();
  });

  it('measures a real download and remembers it across restarts', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'gh-speed-')), 'download-speed.json');
    const clock = { t: 0 };
    const memory = new DownloadSpeedMemory(file, () => clock.t);
    download(memory, clock, 60, 10);
    expect(memory.bytesPerSecond! / MB).toBeCloseTo(10, 0);
    expect(new DownloadSpeedMemory(file).bytesPerSecond! / MB).toBeCloseTo(10, 0);
  });

  it('ignores short or tiny downloads and half-finished mods', () => {
    const clock = { t: 0 };
    const memory = new DownloadSpeedMemory(null, () => clock.t);
    download(memory, clock, 5, 10);
    expect(memory.bytesPerSecond).toBeNull();
    download(memory, clock, 20, 0.5);
    expect(memory.bytesPerSecond).toBeNull();
    // Already 3 GB done when first seen: that is not a 3 GB/s burst.
    download(memory, clock, 20, 5, { b: 3000 * MB });
    expect(memory.bytesPerSecond! / MB).toBeCloseTo(5, 0);
  });

  it('blends new downloads into the average', () => {
    const clock = { t: 0 };
    const memory = new DownloadSpeedMemory(null, () => clock.t);
    download(memory, clock, 30, 10);
    download(memory, clock, 30, 20);
    const mb = memory.bytesPerSecond! / MB;
    expect(mb).toBeGreaterThan(12);
    expect(mb).toBeLessThan(18);
  });
});
