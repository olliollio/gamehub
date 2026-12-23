import type { BrowseServer } from '../../../shared/ipc';

/**
 * Restart times from the server list. LauncherDB works them out from its checks; the list carries the
 * next restart as of when it was made, so an older list is counted on by the interval.
 */
export type RestartPlan = Pick<BrowseServer, 'restartEveryMin' | 'nextRestartAt'>;

/** From this close to a restart on, Join asks first: loading into the game takes a few minutes too. */
export const RESTART_SOON_MS = 10 * 60_000;

/** The server's next restart (Unix ms); null when the list does not know it. */
export function nextRestart(plan: RestartPlan | undefined, now = Date.now()): number | null {
  const at = plan?.nextRestartAt;
  if (!at) return null;
  if (at > now) return at;
  const every = (plan.restartEveryMin ?? 0) * 60_000;
  if (every <= 0) return null;
  return at + (Math.floor((now - at) / every) + 1) * every;
}

/** Milliseconds until a restart that is only minutes away; null when none is near. */
export function restartSoon(plan: RestartPlan | undefined, now = Date.now()): number | null {
  const next = nextRestart(plan, now);
  return next !== null && next - now <= RESTART_SOON_MS ? next - now : null;
}
