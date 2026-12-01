import { resolve4 } from 'node:dns/promises';

/** The GameHub server list service answered, but not with a list (e.g. HTTP 503). */
export class ListHttpError extends Error {
  constructor(readonly status: number) {
    super(`Server list returned HTTP ${status}`);
    this.name = 'ListHttpError';
  }
}

/** Why a server list could not be loaded; each kind gets its own message. */
export type ListFailure = 'offline' | 'local-api-down' | 'api-unreachable' | 'api-error' | 'bad-data';

/** True for errors where no answer came back at all (refused, DNS failed, timed out). */
export function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  // Node's fetch throws TypeError('fetch failed') with the socket error as `cause`.
  return err instanceof TypeError && err.message === 'fetch failed';
}

export function isLocalAddress(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '::1' || /^127\./.test(host);
  } catch {
    return false;
  }
}

/**
 * Checks whether this PC is online at all, independent of the GameHub service:
 * a live DNS query for Steam's domain (not answered from the OS cache) within 3 seconds.
 */
export async function hasInternet(osSaysOnline: () => boolean = () => true): Promise<boolean> {
  if (!osSaysOnline()) return false;
  const lookup = resolve4('steampowered.com').then(
    (a) => a.length > 0,
    () => false,
  );
  const timeout = new Promise<boolean>((r) => setTimeout(() => r(false), 3000));
  return Promise.race([lookup, timeout]);
}

export async function classifyListFailure(err: unknown, baseUrl: string, internet: () => Promise<boolean>): Promise<ListFailure> {
  if (err instanceof ListHttpError) return 'api-error';
  if (!isNetworkError(err)) return 'bad-data';
  // A local development API is reachable without internet, so check it first.
  if (isLocalAddress(baseUrl)) return 'local-api-down';
  return (await internet()) ? 'api-unreachable' : 'offline';
}

export function listFailureMessage(kind: ListFailure, opts: { game: string; baseUrl: string; status?: number }): string {
  switch (kind) {
    case 'offline':
      return 'No internet connection. Check your network or Wi-Fi, then press Reload.';
    case 'local-api-down':
      return `The local GameHub server list service is not running (${opts.baseUrl}). Start it with "npm run api" in the gamehub folder, then press Reload.`;
    case 'api-unreachable':
      return `The GameHub server cannot be reached right now. Your internet connection works, so the problem is on our side. Try again in a few minutes.`;
    case 'api-error':
      return `The GameHub server could not deliver the ${opts.game} server list right now${opts.status ? ` (error ${opts.status})` : ''}. Try again in a few minutes.`;
    case 'bad-data':
      return `The ${opts.game} server list arrived in a format this version cannot read. Check for an app update.`;
  }
}

/** Turns a failed list fetch into a message that says what is wrong and what to do. */
export async function describeListFailure(
  err: unknown,
  opts: { game: string; baseUrl: string; internet: () => Promise<boolean> },
): Promise<string> {
  const kind = await classifyListFailure(err, opts.baseUrl, opts.internet);
  return listFailureMessage(kind, { game: opts.game, baseUrl: opts.baseUrl, status: err instanceof ListHttpError ? err.status : undefined });
}
