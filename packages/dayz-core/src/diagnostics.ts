import os from 'node:os';

/**
 * Why Steam or DayZ cannot be used, as a reason code plus the next step for the player, and a
 * text report they can paste into a support chat. Pure: the caller collects the facts.
 */

export type SetupProblemCode =
  | 'steam-not-found'
  | 'steam-not-running'
  | 'steam-api-failed'
  | 'steam-disabled'
  | 'elevated'
  | 'dayz-path-missing'
  | 'dayz-not-found'
  | 'dayz-not-installed';

export interface SetupFacts {
  platform: NodeJS.Platform;
  appVersion: string;
  steamPath: string | null;
  steamDirValid: boolean;
  steamProcessRunning: boolean;
  /** Steamworks could be initialised (Workshop downloads work). */
  steamworksReady: boolean;
  /** Message of the last Steamworks init failure, if any. */
  steamworksError: string | null;
  steamworksDisabled: boolean;
  /** GameHub runs with administrator rights. */
  elevated: boolean;
  dayzPath: string | null;
  dayzExeFound: boolean;
  /** Steam lists DayZ as installed (appmanifest_221100.acf). */
  dayzInstalledInSteam: boolean;
  dayzBuild: string | null;
}

export interface SetupProblem {
  code: SetupProblemCode;
  severity: 'error' | 'warning';
  title: string;
  fix: string;
}

export function diagnoseSetup(f: SetupFacts): SetupProblem[] {
  const problems: SetupProblem[] = [];

  if (!f.steamPath || !f.steamDirValid) {
    problems.push({
      code: 'steam-not-found',
      severity: 'error',
      title: 'Steam was not found on this PC.',
      fix: 'Install Steam, or pick its folder under Settings → Game folders. If Steam is on another drive, start it once and press "Detect again".',
    });
  } else if (f.steamworksDisabled) {
    problems.push({
      code: 'steam-disabled',
      severity: 'warning',
      title: 'Steam integration is switched off for this start (GAMEHUB_DISABLE_STEAMWORKS=1).',
      fix: 'Start GameHub without this setting to download mods through Steam.',
    });
  } else if (!f.steamProcessRunning) {
    problems.push({
      code: 'steam-not-running',
      severity: 'error',
      title: 'Steam is installed but not running.',
      fix: 'Start Steam and sign in, then press "Check again". Mods cannot be downloaded without it.',
    });
  } else if (!f.steamworksReady) {
    if (f.elevated) {
      problems.push({
        code: 'elevated',
        severity: 'error',
        title: 'GameHub runs as administrator, so Windows does not let it talk to Steam.',
        fix: 'Close GameHub and start it normally (not "Run as administrator").',
      });
    } else {
      problems.push({
        code: 'steam-api-failed',
        severity: 'error',
        title: 'Steam is running, but GameHub could not connect to it.',
        fix: 'Wait until Steam has finished starting and you are signed in, then press "Check again". If it keeps failing, an antivirus may have blocked GameHub\'s Steam component (steamworks).',
      });
    }
  }

  if (!f.dayzPath) {
    problems.push({
      code: 'dayz-path-missing',
      severity: 'error',
      title: 'The DayZ folder is not set.',
      fix: 'Pick the DayZ folder under Settings → Game folders, or press "Detect again".',
    });
  } else if (!f.dayzExeFound) {
    problems.push(
      f.dayzInstalledInSteam
        ? {
            code: 'dayz-not-found',
            severity: 'error',
            title: 'DayZ_BE.exe is not in the selected DayZ folder.',
            fix: 'Pick the folder that contains DayZ_BE.exe (usually …\\steamapps\\common\\DayZ), or verify the game files in Steam.',
          }
        : {
            code: 'dayz-not-installed',
            severity: 'error',
            title: 'Steam does not have DayZ installed.',
            fix: 'Install DayZ from your Steam library, then press "Check again".',
          },
    );
  }
  return problems;
}

/**
 * Plain-text report for a support chat. The user name and home folder are replaced, because
 * paths show up in error messages too.
 */
export function setupReport(f: SetupFacts, problems: SetupProblem[], home = os.homedir(), user = safeUserName()): string {
  const lines = [
    `GameHub ${f.appVersion} on ${f.platform} (${os.release()})`,
    `Problems: ${problems.length ? problems.map((p) => p.code).join(', ') : 'none'}`,
    `Steam path: ${f.steamPath ?? '-'} (valid: ${f.steamDirValid})`,
    `Steam running: ${f.steamProcessRunning}`,
    `Steamworks ready: ${f.steamworksReady}${f.steamworksDisabled ? ' (disabled)' : ''}`,
    `Steamworks error: ${f.steamworksError ?? '-'}`,
    `Administrator: ${f.elevated}`,
    `DayZ path: ${f.dayzPath ?? '-'} (exe found: ${f.dayzExeFound}, installed in Steam: ${f.dayzInstalledInSteam})`,
    `DayZ build: ${f.dayzBuild ?? '-'}`,
  ];
  return redact(lines.join('\n'), home, user);
}

export function redact(text: string, home: string, user: string | null): string {
  let out = text;
  if (home) out = out.split(home).join('%USERPROFILE%').split(home.replace(/\\/g, '/')).join('%USERPROFILE%');
  if (user && user.length >= 3) out = out.replace(new RegExp(escapeRegExp(user), 'gi'), '<user>');
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeUserName(): string | null {
  try {
    return os.userInfo().username;
  } catch {
    return null;
  }
}
