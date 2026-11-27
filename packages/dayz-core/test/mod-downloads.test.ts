import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DownloadQueue, UGC_STATE, type UgcClient } from '../src/mod-downloads.js';
import { ModUsageStore } from '../src/mod-usage.js';
import { checkModFolder } from '../src/mod-health.js';

interface FakeItem {
  state: number;
  current: number;
  total: number;
  timestamp: number;
  /** Bytes Steam fetches per tick once requested; 0 = Steam ignores the request. */
  rate: number;
  requested: boolean;
}

/** Minimal Steam: a requested item downloads `rate` bytes per advance() and then installs. */
class FakeSteam implements UgcClient {
  items = new Map<string, FakeItem>();
  subscribed: string[] = [];
  requests: string[] = [];
  clock = 1_000_000;

  add(id: string, init: Partial<FakeItem>): void {
    this.items.set(id, { state: 0, current: 0, total: 1000, timestamp: 100, rate: 500, requested: false, ...init });
  }

  async subscribe(id: bigint): Promise<void> {
    const it = this.items.get(String(id))!;
    this.subscribed.push(String(id));
    it.state |= UGC_STATE.SUBSCRIBED;
  }

  download(id: bigint): boolean {
    const it = this.items.get(String(id))!;
    this.requests.push(String(id));
    if (it.rate > 0 && (!(it.state & UGC_STATE.INSTALLED) || it.state & UGC_STATE.NEEDS_UPDATE)) {
      it.requested = true;
      it.state |= UGC_STATE.DOWNLOAD_PENDING;
    }
    return true;
  }

  state(id: bigint): number {
    return this.items.get(String(id))!.state;
  }

  downloadInfo(id: bigint) {
    const it = this.items.get(String(id))!;
    return it.requested ? { current: BigInt(it.current), total: BigInt(it.total) } : null;
  }

  installInfo(id: bigint) {
    const it = this.items.get(String(id))!;
    return it.state & UGC_STATE.INSTALLED ? { folder: 'x', sizeOnDisk: BigInt(it.total), timestamp: it.timestamp } : null;
  }

  /** One second of Steam work: only the first requested item downloads, like the real client. */
  advance(): void {
    this.clock += 1000;
    const active = [...this.items.values()].find((i) => i.requested);
    if (!active) return;
    active.state = (active.state & ~UGC_STATE.DOWNLOAD_PENDING) | UGC_STATE.DOWNLOADING;
    active.current = Math.min(active.total, active.current + active.rate);
    if (active.current >= active.total) {
      active.requested = false;
      active.state = (active.state & ~(UGC_STATE.DOWNLOADING | UGC_STATE.NEEDS_UPDATE)) | UGC_STATE.INSTALLED;
      active.timestamp += 1000;
    }
  }
}

function setup(timing = {}) {
  const steam = new FakeSteam();
  const finished: string[] = [];
  const queue = new DownloadQueue({
    getClient: () => steam,
    now: () => steam.clock,
    onFinished: (i) => finished.push(i.workshopId),
    timing,
  });
  const run = async (seconds: number) => {
    for (let s = 0; s < seconds; s++) {
      await queue.tick();
      steam.advance();
    }
    await queue.tick();
  };
  return { steam, queue, finished, run };
}

describe('DownloadQueue', () => {
  it('installs missing mods one after another and reports progress', async () => {
    const { steam, queue, finished, run } = setup();
    steam.add('111', {});
    steam.add('222', {});
    steam.add('333', {});
    queue.enqueue([{ workshopId: '111', name: 'CF' }, { workshopId: '222' }, { workshopId: '333' }]);

    await queue.tick();
    // Two handed to Steam, the third still waits in GameHub's queue.
    expect(steam.subscribed).toEqual(['111', '222']);
    expect(queue.snapshot().queued).toBe(1);

    steam.advance();
    await queue.tick();
    const first = queue.get('111')!;
    expect(first.state).toBe('downloading');
    expect(first.bytesDone).toBe(500);
    expect(first.bytesTotal).toBe(1000);

    await run(10);
    expect(finished).toEqual(['111', '222', '333']);
    expect(queue.busy).toBe(false);
    expect(queue.get('333')!.kind).toBe('install');
  });

  it('does not call an outdated mod done before its files changed', async () => {
    const { steam, queue, finished, run } = setup();
    // Installed + needs update: Steam reports INSTALLED from the start.
    steam.add('444', { state: UGC_STATE.SUBSCRIBED | UGC_STATE.INSTALLED | UGC_STATE.NEEDS_UPDATE, rate: 250 });
    queue.enqueue([{ workshopId: '444' }]);
    await queue.tick();
    expect(queue.get('444')!.kind).toBe('update');
    expect(queue.get('444')!.state).toBe('downloading');
    await run(2);
    expect(finished).toEqual([]);
    await run(4);
    expect(finished).toEqual(['444']);
  });

  it('treats a Workshop edit without new files as done after two quiet requests', async () => {
    const { steam, queue, finished, run } = setup({ quietRetriggerMs: 3000, quietAfterRetriggerMs: 3000 });
    // Our timestamp check said "outdated", but Steam has nothing to fetch.
    steam.add('555', { state: UGC_STATE.SUBSCRIBED | UGC_STATE.INSTALLED, rate: 0 });
    queue.enqueue([{ workshopId: '555' }]);
    await run(2);
    expect(finished).toEqual([]);
    await run(6);
    expect(finished).toEqual(['555']);
    expect(steam.requests.filter((r) => r === '555').length).toBe(2);
    expect(queue.get('555')!.message).toMatch(/no new files/);
  });

  it('lets a join jump the queue and pauses normal downloads', async () => {
    const { steam, queue, run } = setup();
    steam.add('1', { total: 10_000 });
    steam.add('2', { total: 10_000 });
    steam.add('9', {});
    queue.enqueue([{ workshopId: '1' }, { workshopId: '2' }]);
    await run(1);
    queue.enqueue([{ workshopId: '9' }], { priority: true });
    await queue.tick();
    expect(queue.get('9')!.state).toBe('downloading');
    expect(queue.get('1')!.state).toBe('queued');
    expect(queue.snapshot().items[0]!.workshopId).toBe('9');
  });

  it('fails when Steam never starts, and retry puts it back', async () => {
    const { steam, queue, run } = setup({ failAfterNoProgressMs: 5000, reRequestEveryMs: 2000 });
    steam.add('777', { rate: 0 });
    queue.enqueue([{ workshopId: '777' }]);
    await run(7);
    const item = queue.get('777')!;
    expect(item.state).toBe('failed');
    expect(steam.requests.filter((r) => r === '777').length).toBeGreaterThan(1);
    queue.act('retry', '777');
    expect(queue.get('777')!.state).toBe('queued');
  });

  it('skip, prioritize, remove and clear work on the right items', async () => {
    const { steam, queue } = setup();
    for (const id of ['10', '20', '30', '40']) steam.add(id, {});
    queue.enqueue(['10', '20', '30', '40'].map((workshopId) => ({ workshopId })));
    await queue.tick();
    queue.act('prioritize', '40');
    expect(queue.snapshot().items.map((i) => i.workshopId)).toEqual(['10', '20', '40', '30']);
    queue.act('skip', '10');
    expect(queue.get('10')!.state).toBe('skipped');
    queue.act('remove', '30');
    expect(queue.get('30')).toBeUndefined();
    queue.act('clearFinished');
    expect(queue.get('10')).toBeUndefined();
    queue.act('clearQueue');
    expect(queue.snapshot().items.map((i) => i.workshopId)).toEqual(['20']);
  });

  it('does not add an id twice and fails everything when Steam is gone', async () => {
    let client: UgcClient | null = null;
    const queue = new DownloadQueue({ getClient: () => client });
    queue.enqueue([{ workshopId: '1' }, { workshopId: '1' }, { workshopId: 'abc' }]);
    queue.enqueue([{ workshopId: '1' }]);
    expect(queue.snapshot().items).toHaveLength(1);
    await queue.tick();
    expect(queue.get('1')!.state).toBe('failed');
    expect(queue.get('1')!.message).toMatch(/Steam is not running/);
  });
});

describe('ModUsageStore', () => {
  it('records joins, persists and finds servers using a mod', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'usage-')), 'mod-usage.json');
    let now = 1000;
    const store = new ModUsageStore(file, () => now);
    store.recordJoin('1.2.3.4:2302', 'Alpha', ['1', '2', 'bad']);
    now = 2000;
    store.recordJoin('5.6.7.8:2302', 'Beta', ['2']);

    const reloaded = new ModUsageStore(file, () => 9999);
    expect(reloaded.since).toBe(1000);
    expect(reloaded.usage('2')).toEqual({ lastUsed: 2000, joins: 2 });
    expect(reloaded.usage('1')).toEqual({ lastUsed: 1000, joins: 1 });
    expect(reloaded.serversUsing('2')).toEqual(['5.6.7.8:2302', '1.2.3.4:2302']);
    expect(reloaded.server('1.2.3.4:2302')!.mods).toEqual(['1', '2']);
  });
});

describe('checkModFolder', () => {
  it('flags missing, empty and broken mod folders', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'modhealth-'));
    expect(checkModFolder(path.join(root, 'nope')).issues).toEqual(['missing-folder']);

    const empty = path.join(root, 'empty');
    mkdirSync(empty);
    expect(checkModFolder(empty).issues).toEqual(['empty-folder']);

    const noPbo = path.join(root, 'nopbo');
    mkdirSync(path.join(noPbo, 'Addons'), { recursive: true });
    writeFileSync(path.join(noPbo, 'meta.cpp'), 'name = "x";');
    expect(checkModFolder(noPbo).issues).toEqual(['no-pbo']);

    const broken = path.join(root, 'broken');
    mkdirSync(path.join(broken, 'addons'), { recursive: true });
    writeFileSync(path.join(broken, 'addons', 'a.pbo'), 'data');
    writeFileSync(path.join(broken, 'addons', 'b.pbo'), '');
    expect(checkModFolder(broken).issues).toEqual(['empty-pbo']);

    writeFileSync(path.join(broken, 'addons', 'b.pbo'), 'data');
    expect(checkModFolder(broken)).toEqual({ ok: true, issues: [], pboCount: 2 });
  });
});
