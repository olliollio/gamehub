/*
 * Server owners' part of LauncherDB's API: Steam sign-in, codes and proved servers (ClaimPage.astro).
 * The sign-in is a cookie of api.gamehubdb.io that scripts cannot read. The API answers these calls only
 * for pages on https://www.gamehubdb.io, so the page cannot be signed in to from localhost or ollio.de.
 */
import type { GameKey } from '../games';

const API = 'https://api.gamehubdb.io/v1/owner';

export interface OwnedServer {
  game: GameKey;
  id: number;
  name: string | null;
  address: string | null;
  /** In the public server list right now. */
  listed: boolean;
}
export interface ProvedServer extends OwnedServer {
  verifiedAt: string;
  /** Why it has to be proved again; until then it does not count as theirs. */
  recheck: 'new_tenant' | 'gone' | null;
}
export interface Claim {
  id: number;
  code: string;
  expiresAt: string;
  /** False for SCUM and ARK: only the regular checks see their names. */
  canLookNow: boolean;
  server: OwnedServer;
}
export type Me = { signedIn: false } | { signedIn: true; steamId: string; servers: ProvedServer[]; claims: Claim[] };
export type Look = { proved: true } | { proved: false; why: 'no_code' | 'no_answer' | 'wait'; name?: string };

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const response = await fetch(API + path, {
    method,
    credentials: 'include',
    signal: AbortSignal.timeout(20_000),
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new ApiError(response.status);
  return response.json() as Promise<T>;
}

/** Where a click on "Sign in with Steam" leads; the visitor comes back to `page` with ?signin=ok or failed. */
export const loginUrl = (page: string) => `${API}/login?next=${encodeURIComponent(page)}`;

export const getMe = () => call<Me>('GET', '/me');
export const newClaim = (game: GameKey, address: string) => call<Claim>('POST', '/claims', { game, address });
export const look = (claim: number) => call<Look>('POST', `/claims/${claim}/look`);
export const dropClaim = (claim: number) => call('DELETE', `/claims/${claim}`);
export const dropServer = (game: GameKey, id: number) => call('DELETE', `/servers/${game}/${id}`);
export const signOut = () => call('POST', '/logout');
export const deleteAccount = () => call('DELETE', '/me');
