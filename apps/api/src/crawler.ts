import { decodeDayZRules, fetchPublishedFileDetails, queryInfo, queryPlayers, queryRules, type Logger } from '@gamehub/dayz-core';
import type { ModDetails, ServerStore } from './store.js';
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
  /** A2S_PLAYER, asked on busy servers for the bot check. */
  queryPlayers?: typeof queryPlayers;
}

/** Servers with fewer players are not checked for bots: too little to judge, and too many to ask. */
const BOT_CHECK_MIN_PLAYERS = 8;

/** Reads mod lists via A2S_RULES for servers whose list is missing or stale. */
export async function crawlRound(store: ServerStore, options: CrawlerOptions, log: Logger): Promise<{ ok: number; failed: number }> {
  const due = store.dueForCrawl(options.ttlMs, options.batchSize ?? 2000);
  const query = options.query ?? queryRules;
  const info = options.queryInfo ?? queryInfo;
  const players = options.queryPlayers ?? queryPlayers;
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
          const [rules, details, times] = await Promise.all([
            query(rec.ip, rec.queryPort, opts),
            info(rec.ip, rec.queryPort, opts).catch(() => null),
            rec.players >= BOT_CHECK_MIN_PLAYERS ? players(rec.ip, rec.queryPort, opts).catch(() => null) : Promise.resolve(null),
          ]);
          const decoded = decodeDayZRules(rules);
          store.recordMods(key, decoded?.mods ?? [], decoded?.truncated ?? false, details?.passwordProtected ?? null, times);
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

export interface ModSizeOptions {
  /** Sizes older than this are read again (mods grow with updates). */
  ttlMs: number;
  /** Upper bound per round; Steam answers 100 ids per request. */
  batchSize?: number;
  fetchDetails?: typeof fetchPublishedFileDetails;
}

/** Reads Workshop download sizes for mods the listed servers use (public Steam API, no key). */
export async function updateModSizes(store: ServerStore, options: ModSizeOptions, log: Logger): Promise<number> {
  const ids = store.modsNeedingSize(options.ttlMs, options.batchSize ?? 3000);
  if (ids.length === 0) return 0;
  const { details, failed } = await (options.fetchDetails ?? fetchPublishedFileDetails)(ids, { logger: log });
  const read = new Map<string, ModDetails>();
  for (const [id, d] of details) read.set(id, { bytes: d.fileSize, discord: d.discordInvites, exists: d.result === 1 });
  store.recordModDetails(read);
  log.info(`[mod sizes] ${read.size} read, ${failed.length} failed of ${ids.length}`);
  return read.size;
}
