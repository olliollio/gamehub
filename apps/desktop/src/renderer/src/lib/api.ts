import type { GameHubApi } from '../../../shared/ipc';
import { locale } from './i18n';

declare global {
  interface Window {
    gamehub: GameHubApi;
  }
}

export const api: GameHubApi = window.gamehub;

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes) return '–';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function formatDate(unixSeconds: number): string {
  if (!unixSeconds) return '–';
  return new Date(unixSeconds * 1000).toLocaleDateString(locale());
}
