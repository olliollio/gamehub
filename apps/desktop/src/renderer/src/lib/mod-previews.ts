import { useEffect, useState } from 'react';
import { api } from './api';

/**
 * Workshop preview images (small thumbnails) for mod lists. Lookups are batched: every row asks
 * for its mod, and one request a moment later fetches all of them. Results live for the session;
 * null means the mod has no image (or the app can't look it up).
 */
const known = new Map<string, string | null>();
const waiting = new Set<string>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

async function flush() {
  timer = null;
  const ids = [...waiting];
  waiting.clear();
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400); // the backend takes at most 500 ids per call
    const found = await api.getModPreviews(chunk).catch(() => ({}) as Record<string, string>);
    for (const id of chunk) known.set(id, found[id] ?? null);
  }
  for (const notify of listeners) notify();
}

function request(id: string) {
  if (known.has(id) || waiting.has(id)) return;
  waiting.add(id);
  timer ??= setTimeout(() => void flush(), 30);
}

/** The thumbnail URL of a mod: undefined while loading, null when there is none. */
export function useModPreview(workshopId: string): string | null | undefined {
  const [, rerender] = useState(0);
  useEffect(() => {
    if (known.has(workshopId)) return;
    const notify = () => known.has(workshopId) && rerender((n) => n + 1);
    listeners.add(notify);
    request(workshopId);
    return () => void listeners.delete(notify);
  }, [workshopId]);
  return known.get(workshopId);
}
