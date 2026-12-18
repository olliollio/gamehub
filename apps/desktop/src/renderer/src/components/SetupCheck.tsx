import { useCallback, useEffect, useState } from 'react';
import type { EnvironmentStatus, GameId, SetupProblemView, SetupStatus } from '../../../shared/ipc';
import { GAMES } from '@gamehub/games';
import { api } from '../lib/api';
import { Badge, Button, Card, Spinner } from './ui';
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

/** Problems that matter for `game`: the DayZ folder only counts on the DayZ tab. */
function problemsFor(game: GameId, status: SetupStatus | null): SetupProblemView[] {
  return status?.problems.filter((p) => game === 'dayz' || !p.code.startsWith('dayz-')) ?? [];
}

/** The support report for one game: other games leave out the DayZ lines and name their own install state. */
function reportFor(game: GameId, status: SetupStatus, installed: GameId[] | null): string {
  let lines = status.report.split('\n');
  if (game !== 'dayz') {
    const codes = problemsFor(game, status).map((p) => p.code);
    lines = lines
      .filter((l) => !l.startsWith('DayZ '))
      .map((l) => (l.startsWith('Problems: ') ? `Problems: ${codes.length ? codes.join(', ') : 'none'}` : l));
  }
  const known = installed && installed.length > 0;
  lines.splice(1, 0, `Game: ${GAMES[game].name} (installed in Steam: ${known ? installed.includes(game) : 'unknown'})`);
  return lines.join('\n');
}

/**
 * Top card of every game tab in Settings (same layout for all games, Olli 2026-12-18): status
 * badges (game installed, Steam client, for DayZ also its folder), what keeps the game from
 * working and how to fix it, "Check again" and a report to copy.
 */
export function SetupCheck({ game, env, onRefreshEnv }: { game: GameId; env: EnvironmentStatus | null; onRefreshEnv: () => Promise<void> }) {
  const [status, check, checking] = useSetupStatus();
  const [copied, setCopied] = useState(false);
  // null while asking Steam; empty when Steam could not tell (then no badge).
  const [installed, setInstalled] = useState<GameId[] | null>(null);
  const loadInstalled = useCallback(() => api.installedGames().then(setInstalled, () => setInstalled([])), []);
  useEffect(() => {
    void loadInstalled();
  }, [loadInstalled]);

  const problems = problemsFor(game, status);
  const installKnown = !!installed && installed.length > 0;
  const isInstalled = installKnown && installed.includes(game);

  async function checkAgain() {
    await Promise.all([check(), loadInstalled(), onRefreshEnv()]);
  }

  async function copy() {
    if (!status) return;
    await navigator.clipboard.writeText(reportFor(game, status, installed));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Card className="space-y-3 p-5">
      <div className="flex items-center gap-3">
        <h2 className="flex-1 text-sm font-semibold">{t('Setup check')}</h2>
        <Button onClick={checkAgain} disabled={checking}>
          {checking ? <Spinner /> : null} {t('Check again')}
        </Button>
        <Button onClick={copy} disabled={!status} title={t('Copies a report without your user name or folder paths')}>
          {copied ? t('Copied') : t('Copy report')}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted">
        {installKnown && (
          <span>
            {t('Game')} {isInstalled ? <Badge tone="good">{t('installed')}</Badge> : <Badge tone="warn">{t('not installed')}</Badge>}
          </span>
        )}
        {env && (
          <span>
            {t('Steam client')} {env.steamApiReady ? <Badge tone="good">{t('connected')}</Badge> : <Badge tone="warn">{t('not running')}</Badge>}
          </span>
        )}
        {game === 'dayz' && env && (
          <span>
            {t('DayZ folder')} {env.dayzFound ? <Badge tone="good">{t('Found')}</Badge> : <Badge tone="bad">{t('Missing')}</Badge>}
          </span>
        )}
      </div>
      {problems.length > 0 && (
        <ul className="space-y-2">
          {problems.map((p) => (
            <li key={p.code} className={`rounded-md border px-3 py-2 text-sm ${p.severity === 'error' ? 'border-bad/40 bg-bad/10' : 'border-warn/40 bg-warn/10'}`}>
              <div className={p.severity === 'error' ? 'text-bad' : 'text-warn'}>{t(p.title)}</div>
              <div className="mt-0.5 text-muted">{t(p.fix)}</div>
            </li>
          ))}
        </ul>
      )}
      {game !== 'dayz' && installKnown && !isInstalled && (
        <p className="font-ui text-[11px] leading-snug text-muted">{t('Steam offers to install {game} when you join a server.', { game: GAMES[game].name })}</p>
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
