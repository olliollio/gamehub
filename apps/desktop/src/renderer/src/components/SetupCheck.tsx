import { useCallback, useEffect, useState } from 'react';
import type { GameId, SetupStatus } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Button, Card, Spinner } from './ui';
import { t } from '../lib/i18n';

const RECHECK_MS = 30_000;
/** While something blocks playing (e.g. Steam closed), look again often, so the note goes away soon after it is fixed. */
const RECHECK_PROBLEM_MS = 5_000;

/** Keeps the setup diagnosis fresh: on mount, every 30 s while mounted, and on demand. */
export function useSetupStatus(): [SetupStatus | null, () => Promise<void>, boolean] {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const check = useCallback(async () => {
    setChecking(true);
    try {
      setStatus(await api.getSetupStatus());
    } finally {
      setChecking(false);
    }
  }, []);
  useEffect(() => {
    void check();
  }, [check]);
  const hasProblem = !!status?.problems.some((p) => p.severity === 'error');
  useEffect(() => {
    const timer = setInterval(check, hasProblem ? RECHECK_PROBLEM_MS : RECHECK_MS);
    return () => clearInterval(timer);
  }, [check, hasProblem]);
  return [status, check, checking];
}

/** Settings card: what keeps Steam or DayZ from working, how to fix it, and a report to copy. */
export function SetupCheck() {
  const [status, check, checking] = useSetupStatus();
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!status) return;
    await navigator.clipboard.writeText(status.report);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Card className="space-y-3 p-5">
      <div className="flex items-center gap-3">
        <h2 className="flex-1 text-sm font-semibold">{t('Setup check')}</h2>
        <Button onClick={check} disabled={checking}>
          {checking ? <Spinner /> : null} {t('Check again')}
        </Button>
        <Button onClick={copy} disabled={!status} title={t('Copies a report without your user name or folder paths')}>
          {copied ? t('Copied') : t('Copy report')}
        </Button>
      </div>
      {!status ? (
        <p className="text-sm text-muted">{t('Checking Steam and DayZ…')}</p>
      ) : status.problems.length === 0 ? (
        <p className="text-sm text-good">{t('Steam is connected and DayZ was found. Everything is ready.')}</p>
      ) : (
        <ul className="space-y-2">
          {status.problems.map((p) => (
            <li key={p.code} className={`rounded-md border px-3 py-2 text-sm ${p.severity === 'error' ? 'border-bad/40 bg-bad/10' : 'border-warn/40 bg-warn/10'}`}>
              <div className={p.severity === 'error' ? 'text-bad' : 'text-warn'}>{t(p.title)}</div>
              <div className="mt-0.5 text-muted">{t(p.fix)}</div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * Small note when something blocks playing `game`; opens the settings tab that fixes it (Steam:
 * General, DayZ folder: DayZ). DayZ problems only count while DayZ is the chosen game.
 */
export function SetupHint({ onOpen, game, compact = false }: { onOpen: (tab: 'general' | 'dayz') => void; game: GameId; compact?: boolean }) {
  const [status] = useSetupStatus();
  const isDayzProblem = (code: string) => code.startsWith('dayz-');
  const first = status?.problems.find((p) => p.severity === 'error' && (game === 'dayz' || !isDayzProblem(p.code)));
  if (!first) return null;
  const open = () => onOpen(isDayzProblem(first.code) ? 'dayz' : 'general');
  if (compact) {
    return (
      <button
        type="button"
        onClick={open}
        title={`${t(first.title)}. ${t(first.fix)}`}
        className="flex h-10 items-center rounded-md bg-bad/10 px-3 font-ui text-[11px] tracking-wider text-bad uppercase transition-colors hover:bg-bad/20"
      >
        {t("Can't play yet")}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={open}
      className="mb-3 w-full rounded-md border border-bad/40 bg-bad/10 px-3 py-2 text-left text-xs text-bad hover:border-bad"
      title={t(first.fix)}
    >
      <div className="font-medium">{t("Can't play yet")}</div>
      <div className="mt-0.5 line-clamp-2 text-muted">{t(first.title)}</div>
    </button>
  );
}
