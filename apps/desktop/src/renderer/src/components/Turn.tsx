import { useState, type ReactNode } from 'react';

/**
 * Turns a refresh icon while `on`, and always finishes the turn it is in (Olli, 2026-12-23): a server
 * that answers at once would otherwise stop it after a few degrees, as if the click did nothing.
 */
export function Turn({ on, accent = false, children }: { on: boolean; /** In the accent colour while it turns. */ accent?: boolean; children: ReactNode }) {
  const [turning, setTurning] = useState(on);
  if (on && !turning) setTurning(true);
  return (
    <span className={`inline-flex ${turning ? `animate-spin ${accent ? 'text-accent' : ''}` : ''}`} onAnimationIteration={() => !on && setTurning(false)}>
      {children}
    </span>
  );
}
