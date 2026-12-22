import { useEffect, useRef, useState } from 'react';
import type { DownloadQueueItem, DownloadQueueView } from '../../../shared/ipc';
import { api, formatBytes } from './api';
import { downloadSeconds, formatWaitShort } from './eta';
import { modSize } from './mod-format';
import type { ServerDownload } from './server-downloads';

/** Where the downloads of a server stand whose join waits for them ("Preparing launch"). */
export interface Preparing {
  /** 0–1 over all its mods. */
  share: number;
  bytesLeft: number;
  /** Bytes per second right now, else the last known speed (0 = unknown). */
  speed: number;
  /** Seconds until the last mod is there; null while no speed is known. */
  seconds: number | null;
  /** The mod Steam is fetching now. */
  current: { name: string | null; done: number; total: number } | null;
  failed: number;
  steamReady: boolean;
}

/**
 * Sums up a server's downloads in the queue. `seen`: mods that were in the queue before, so one that left it
 * ("Clear finished") counts as done; one the queue does not list yet still has to come.
 */
export function summarise(ids: string[], items: DownloadQueueItem[], seen: ReadonlySet<string> = new Set()): Pick<Preparing, 'share' | 'bytesLeft' | 'current' | 'failed'> {
  const byId = new Map(items.map((i) => [i.workshopId, i]));
  let total = 0;
  let got = 0;
  for (const id of ids) {
    const item = byId.get(id);
    if (item?.state === 'skipped') continue;
    const size = modSize(id, item?.bytesTotal);
    total += size;
    if (item ? item.state === 'done' : seen.has(id)) got += size;
    else got += Math.min(item?.bytesDone ?? 0, size);
  }
  const loading = ids.flatMap((id) => byId.get(id) ?? []).filter((i) => i.state === 'downloading');
  // Steam marks several mods as "downloading" at once, most still at 0 bytes: the one with bytes coming in wins.
  const now = loading.find((i) => i.bytesDone > 0 && i.bytesDone < i.bytesTotal) ?? loading[0];
  return {
    share: total > 0 ? got / total : 0,
    bytesLeft: Math.max(0, total - got),
    current: now ? { name: now.name, done: now.bytesDone, total: modSize(now.workshopId, now.bytesTotal) } : null,
    failed: ids.filter((id) => byId.get(id)?.state === 'failed').length,
  };
}

/** Follows a server's downloads; null without one or before the queue is known. */
export function usePreparing(download: ServerDownload | undefined, view: DownloadQueueView | null): Preparing | null {
  // Steam's speed drops to 0 between two mods: the last one keeps the time steady. Before the first: the usual speed here.
  const lastSpeed = useRef(0);
  const [usual, setUsual] = useState(0);
  const seen = useRef(new Set<string>());
  const following = download !== undefined;
  useEffect(() => {
    if (!following) return;
    lastSpeed.current = 0;
    seen.current.clear();
    void api.getDownloadEstimate().then((e) => setUsual(e.averageBytesPerSecond ?? 0), () => undefined);
  }, [following]);
  if (!download || !view) return null;
  if (view.speed > 0) lastSpeed.current = view.speed;
  const speed = lastSpeed.current || usual;
  for (const i of view.items) seen.current.add(i.workshopId);
  const sum = summarise(download.ids, view.items, seen.current);
  return { ...sum, speed, seconds: sum.bytesLeft > 0 || sum.share > 0 ? downloadSeconds(sum.bytesLeft, speed) : null, steamReady: view.steamReady };
}

/** "11MIN", "<1MIN", "2H 10": big in the ring, as in the design. */
export function launchTime(seconds: number): string {
  return formatWaitShort(seconds).replace(' ', '').toUpperCase();
}

/** "3.2 of 5.4 GB": both sizes, the unit only once when it is the same. */
export function sizePair(done: number, total: number): { done: string; total: string } {
  const all = formatBytes(total);
  const got = done > 0 ? formatBytes(done) : `0 ${all.split(' ')[1] ?? 'MB'}`;
  return { done: got.split(' ')[1] === all.split(' ')[1] ? got.split(' ')[0]! : got, total: all };
}
