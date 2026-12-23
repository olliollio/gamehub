import { useEffect, useState } from 'react';
import { formatWaitShort } from '../lib/eta';
import { locale, t } from '../lib/i18n';
import { nextRestart, restartSoon, type RestartPlan } from '../lib/restart';
import { Badge, Button } from './ui';

/**
 * "Restart in 25 min" in the server details (Olli, 2026-12-23). Where the list only knows how often the
 * server restarts, or only its name says so (`hoursByName`), "Restarts every 4 h".
 */
export function RestartBadge({ plan, hoursByName }: { plan: RestartPlan | undefined; hoursByName?: number | null }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const hours = plan?.restartEveryMin ? plan.restartEveryMin / 60 : (hoursByName ?? null);
  const every = hours ? t('Restarts every {n} h', { n: hours.toLocaleString(locale(), { maximumFractionDigits: 1 }) }) : null;
  const next = nextRestart(plan, now);
  if (next === null) return every ? <Badge>{every}</Badge> : null;
  const time = new Date(next).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  return (
    <Badge
      tone={restartSoon(plan, now) !== null ? 'warn' : 'muted'}
      title={[every, t('Next restart at about {time}, estimated from earlier restarts.', { time })].filter(Boolean).join(' · ')}
    >
      {t('Restart in {time}', { time: formatWaitShort((next - now) / 1000) })}
    </Badge>
  );
}

/** Before a join: the server is about to restart and would throw the player out again. */
export function RestartAsk({ plan, onCancel, onJoin }: { plan: RestartPlan | undefined; onCancel: () => void; onJoin: () => void }) {
  const left = restartSoon(plan);
  return (
    <div className="space-y-2 cut-button border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
      <p className="text-warn">
        {left === null
          ? t('This server has probably just restarted. It may need a few minutes to come back.')
          : t('This server probably restarts in {time}. You would be kicked right after joining.', { time: formatWaitShort(left / 1000) })}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {t('Cancel')}
        </Button>
        <Button variant="primary" className="whitespace-nowrap" onClick={onJoin}>
          {t('Join anyway')}
        </Button>
      </div>
    </div>
  );
}
