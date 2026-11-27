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

/**
 * Ends a running DayZ client (and its BattlEye starter). Only for an explicit "close DayZ and
 * join" from the player: unsaved settings changes in DayZ's menu are lost.
 */
export function closeDayZ(): Promise<void> {
  if (process.platform !== 'win32') return Promise.resolve();
  return new Promise((resolve) => {
    const args = DAYZ_PROCESS_NAMES.flatMap((n) => ['/IM', n]);
    execFile('taskkill', ['/F', ...args], { windowsHide: true, timeout: 10_000 }, () => resolve());
  });
}

/** Waits until no DayZ process is left, up to `timeoutMs`. Resolves true when DayZ is gone. */
export async function waitForDayZExit(timeoutMs = 15_000, isRunning: () => Promise<boolean> = isDayZRunning): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isRunning())) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return !(await isRunning());
}

/** True when a process with this image name (e.g. steam.exe) is running. Windows only. */
export function isProcessRunning(imageName: string): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('tasklist', ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(false);
      resolve(parseTasklistCsv(stdout).includes(imageName.toLowerCase()));
    });
  });
}

/** True when this process has administrator rights (`net session` only works elevated). */
export function isElevated(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('net', ['session'], { windowsHide: true, timeout: 5000 }, (err) => resolve(!err));
  });
}
