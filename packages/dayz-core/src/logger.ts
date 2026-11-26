/**
 * Minimal logging interface so the core package stays free of Electron or
 * framework dependencies. The desktop app passes electron-log, the backend
 * passes pino, tests pass nothing.
 */
export interface Logger {
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

const noop = (): void => {};

export const silentLogger: Logger = {
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
};
