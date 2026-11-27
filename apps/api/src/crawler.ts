import { decodeDayZRules, queryInfo, queryRules, type Logger } from '@gamehub/dayz-core';
import type { ServerStore } from './store.js';
import { serverKey } from './store.js';

export interface CrawlerOptions {
  concurrency: number;
  ttlMs: number;
  /** Upper bound per round so one round never takes too long. */
  batchSize?: number;
  timeoutMs?: number;
  query?: typeof queryRules;
  /** A2S_INFO, asked alongside the rules for the password flag. */
  queryInfo?: typeof queryInfo;
}

/** Reads mod lists via A2S_RULES for servers whose list is missing or stale. */
export async function crawlRound(store: ServerStore, options: CrawlerOptions, log: Logger): Promise<{ ok: number; failed: number }> {
  const due = store.dueForCrawl(options.ttlMs, options.batchSize ?? 2000);
  const query = options.query ?? queryRules;
  const info = options.queryInfo ?? queryInfo;
  let ok = 0;
  let failed = 0;
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(options.concurrency, due.length) }, async () => {
      while (next < due.length) {
        const rec = due[next++]!;
        const key = serverKey(rec.ip, rec.gamePort);
        try {
          const opts = { timeoutMs: options.timeoutMs ?? 3000 };
          // The info answer only adds the password flag; a lost info packet must not fail the crawl.
          const [rules, details] = await Promise.all([query(rec.ip, rec.queryPort, opts), info(rec.ip, rec.queryPort, opts).catch(() => null)]);
          const decoded = decodeDayZRules(rules);
          store.recordMods(key, decoded?.mods ?? [], decoded?.truncated ?? false, details?.passwordProtected ?? null);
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
