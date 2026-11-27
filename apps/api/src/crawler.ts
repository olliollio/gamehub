import { decodeDayZRules, queryRules, type Logger } from '@gamehub/dayz-core';
import type { ServerStore } from './store.js';
import { serverKey } from './store.js';

export interface CrawlerOptions {
  concurrency: number;
  ttlMs: number;
  /** Upper bound per round so one round never takes too long. */
  batchSize?: number;
  timeoutMs?: number;
  query?: typeof queryRules;
}

/** Reads mod lists via A2S_RULES for servers whose list is missing or stale. */
export async function crawlRound(store: ServerStore, options: CrawlerOptions, log: Logger): Promise<{ ok: number; failed: number }> {
  const due = store.dueForCrawl(options.ttlMs, options.batchSize ?? 2000);
  const query = options.query ?? queryRules;
  let ok = 0;
  let failed = 0;
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(options.concurrency, due.length) }, async () => {
      while (next < due.length) {
        const rec = due[next++]!;
        const key = serverKey(rec.ip, rec.gamePort);
        try {
          const rules = await query(rec.ip, rec.queryPort, { timeoutMs: options.timeoutMs ?? 3000 });
          const decoded = decodeDayZRules(rules);
          store.recordMods(key, decoded?.mods ?? [], decoded?.truncated ?? false);
          ok++;
        } catch {
          store.recordCrawlFailure(key);
          failed++;
        }
      }
    }),
  );
  if (due.length > 0) log.info(`[crawl] ${ok} ok, ${failed} failed of ${due.length}`);
  return { ok, failed };
}
