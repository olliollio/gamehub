import { isWorkshopId } from './constants.js';
import { extractDiscordInvites } from './discord.js';
import type { Logger } from './logger.js';
import { silentLogger } from './logger.js';

const DETAILS_URL = 'https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/';
/** Steam silently drops items beyond roughly 100 per request. */
const CHUNK_SIZE = 100;
/** Requests at the same time: many parallel ones (hundreds of mods) get slow or time out. */
const PARALLEL = 3;
const RETRY_DELAY_MS = 1500;

export interface PublishedFileDetails {
  workshopId: string;
  /** Steam EResult; 1 = OK, 9 = not found / removed. */
  result: number;
  title: string | null;
  /** Unix seconds of the last update, null when unknown. */
  timeUpdated: number | null;
  fileSize: number | null;
  /** Discord invite codes found in the Workshop description (server mods often link their community). */
  discordInvites: string[];
  banned: boolean;
  /** 0 = public, 1 = friends only, 2 = private, 3 = unlisted. */
  visibility: number | null;
  /** True when the item can be subscribed to by anyone. */
  available: boolean;
}

export interface FetchDetailsOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Pause before the one retry of a failed chunk (tests set 0). */
  retryDelayMs?: number;
  logger?: Logger;
}

export interface FetchDetailsResult {
  details: Map<string, PublishedFileDetails>;
  /** Ids whose chunk request failed (network, timeout, bad JSON). */
  failed: string[];
}

/**
 * Fetches public Workshop metadata. Needs no API key. Never throws: failed chunks
 * are reported in `failed` so callers can degrade instead of blocking the user.
 */
export async function fetchPublishedFileDetails(
  ids: string[],
  options: FetchDetailsOptions = {},
): Promise<FetchDetailsResult> {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 25_000;
  const retryDelayMs = options.retryDelayMs ?? RETRY_DELAY_MS;
  const log = options.logger ?? silentLogger;

  const unique = [...new Set(ids.map(String).filter(isWorkshopId))];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += CHUNK_SIZE) chunks.push(unique.slice(i, i + CHUNK_SIZE));

  const result: FetchDetailsResult = { details: new Map(), failed: [] };

  const request = async (chunk: string[]): Promise<void> => {
    const body = new URLSearchParams({ itemcount: String(chunk.length) });
    chunk.forEach((id, i) => body.append(`publishedfileids[${i}]`, id));
    const res = await doFetch(DETAILS_URL, {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { response?: { publishedfiledetails?: unknown[] } };
    const list = json.response?.publishedfiledetails;
    if (!Array.isArray(list)) throw new Error('unexpected response shape');
    for (const raw of list) {
      const d = parseDetails(raw);
      if (d) result.details.set(d.workshopId, d);
    }
  };

  // A few chunks at a time, each with one retry after a short pause.
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < chunks.length) {
      const chunk = chunks[next++]!;
      try {
        await request(chunk);
      } catch {
        await new Promise((r) => setTimeout(r, retryDelayMs));
        try {
          await request(chunk);
        } catch (err) {
          log.warn(`[Workshop] details request failed for ${chunk.length} mods:`, (err as Error).message);
          result.failed.push(...chunk);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, chunks.length) }, worker));
  return result;
}

function parseDetails(raw: unknown): PublishedFileDetails | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const d = raw as Record<string, unknown>;
  const workshopId = String(d.publishedfileid ?? '');
  if (!isWorkshopId(workshopId)) return null;
  const result = toInt(d.result) ?? 0;
  const visibility = toInt(d.visibility);
  const banned = Boolean(toInt(d.banned));
  return {
    workshopId,
    result,
    title: typeof d.title === 'string' && d.title ? d.title : null,
    timeUpdated: toInt(d.time_updated),
    fileSize: toInt(d.file_size),
    discordInvites: extractDiscordInvites(typeof d.description === 'string' ? d.description : null),
    banned,
    visibility,
    available: result === 1 && !banned && visibility === 0,
  };
}

function toInt(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
