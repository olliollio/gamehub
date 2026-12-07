/**
 * Shared shapes and helpers for the GameHub server list, used by the API service
 * (producer) and the desktop app (consumer).
 */

import type { ServerDiscord } from './discord.js';

/**
 * Where a server stands, from its IP address (GameHub service, DB-IP data). In this order in the
 * app's region filter. `ru` is Russia and the CIS, `oce` Australia and Oceania, `sa` South and
 * Central America, `af` Africa.
 */
export const SERVER_REGIONS = ['eu', 'us-east', 'us-west', 'ru', 'asia', 'oce', 'sa', 'af'] as const;
export type ServerRegion = (typeof SERVER_REGIONS)[number];

export interface ServerKeywordInfo {
  battlEye: boolean;
  perspective: '1PP' | '3PP' | null;
  /** Players waiting in the login queue (`lqs<n>`). */
  queue: number | null;
  /** In-game time `HH:MM`. */
  gameTime: string | null;
  /** Server advertises mods (`mod` keyword). */
  modded: boolean;
}

/** Interprets DayZ's A2S/Steam keywords, e.g. `battleye,no3rd,external,lqs0,etm4.000000,mod,14:05`. */
export function parseServerKeywords(keywords: string[] | string): ServerKeywordInfo {
  const list = Array.isArray(keywords) ? keywords : keywords.split(',').map((k) => k.trim()).filter(Boolean);
  const queue = list.find((k) => /^lqs\d+$/.test(k));
  return {
    battlEye: list.includes('battleye'),
    // `no3rd` = third person switched off. Checked against the live Steam list (2026-12-01):
    // 228 servers named "1PP" carry it and 14 do not; of those named "3PP" only 2 carry it.
    perspective: list.length === 0 ? null : list.includes('no3rd') ? '1PP' : '3PP',
    queue: queue ? Number(queue.slice(3)) : null,
    gameTime: list.find((k) => /^\d{1,2}:\d{2}$/.test(k)) ?? null,
    modded: list.includes('mod'),
  };
}

export interface PublicServer {
  /** `ip:gamePort` – what players type and what DayZ's -connect/-port need. */
  address: string;
  queryPort: number;
  name: string;
  map: string;
  players: number;
  maxPlayers: number;
  queue: number | null;
  version: string;
  perspective: '1PP' | '3PP' | null;
  gameTime: string | null;
  battlEye: boolean;
  modded: boolean;
  /** Workshop ids in load order; null until the crawler has read the server. */
  modIds: string[] | null;
  modsIncomplete: boolean;
  /** Unix ms when the mod list was last read or confirmed; null without one (newer API versions). */
  modsCheckedAt?: number | null;
  /** Unix ms when the server last had players. */
  lastPopulated: number;
  /** Join needs a password; null until the crawler has asked the server. */
  passwordProtected: boolean | null;
  /** The server's Discord, where one was found and Discord confirmed the invite (newer API versions). */
  discord?: ServerDiscord | null;
  /** Why this may be a fake server (bots, copied name, test server); absent when nothing stands out. */
  suspect?: string[];
  /** Paid DLCs the server needs (`frostline`, `badlands`); absent when none. */
  dlcs?: string[];
  /** Where the server stands, by its IP address; absent when unknown (newer API versions). */
  region?: ServerRegion;
}

export interface ServerListResponse {
  generatedAt: number;
  servers: PublicServer[];
  /** Workshop id → mod name, for every mod referenced in `servers`. */
  modNames: Record<string, string>;
  /** Workshop id → download size in bytes, where known (older API versions do not send it). */
  modSizes?: Record<string, number>;
}
