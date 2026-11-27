import { execFile } from 'node:child_process';

/** Process names of a running DayZ client (BattlEye starts DayZ_x64.exe). */
export const DAYZ_PROCESS_NAMES = ['DayZ_x64.exe', 'DayZ_BE.exe'] as const;

/** Parses `tasklist /FO CSV /NH` output into lower-cased image names. */
export function parseTasklistCsv(output: string): string[] {
  return output
    .split(/\r?\n/)
    .map((line) => line.match(/^"([^"]+)"/)?.[1]?.toLowerCase())
    .filter((name): name is string => !!name);
}

/**
 * True when a DayZ client process is running. Windows only; elsewhere always false.
 * Starting DayZ a second time while the first instance loads fails with 0xc000009a.
 */
export function isDayZRunning(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('tasklist', ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(false);
      const running = new Set(parseTasklistCsv(stdout));
      resolve(DAYZ_PROCESS_NAMES.some((n) => running.has(n.toLowerCase())));
    });
  });
}
