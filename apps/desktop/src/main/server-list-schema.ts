import { z } from 'zod';
import type { PublicServer, ServerListResponse } from '@gamehub/dayz-core';
import { GAME_IDS, type GameServer, type GameServerListResponse, type RustServerInfo } from '@gamehub/games';

/** Upper bound for one list; DayZ has a few thousand populated servers. */
export const MAX_SERVERS = 50_000;
const MAX_MOD_NAMES = 100_000;

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/**
 * True for an IPv4 address that can belong to a public game server. Private, loopback,
 * link-local, carrier-grade NAT, multicast and reserved ranges are refused: the list
 * from the GameHub service never needs them, and the ping sweep must not be pointed at
 * the player's own network or at broadcast addresses.
 */
export function isPublicIpv4(ip: string): boolean {
  if (!IPV4.test(ip)) return false;
  const [a, b] = ip.split('.').map(Number) as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10 carrier-grade NAT
  if (a === 169 && b === 254) return false; // link-local
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0) return false; // 192.0.0.0/24 and 192.0.2.0/24
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

const port = z.number().int().min(1).max(65535);
const workshopId = z.string().regex(/^\d{1,20}$/);

const publicServer = z.object({
  address: z.string().max(21).refine((a) => {
    const m = a.match(/^([\d.]+):(\d{1,5})$/);
    return !!m && isPublicIpv4(m[1]!) && Number(m[2]) >= 1 && Number(m[2]) <= 65535;
  }),
  queryPort: port,
  name: z.string().transform((s) => s.slice(0, 256)),
  map: z.string().transform((s) => s.slice(0, 64)),
  players: z.number().int().min(0).max(10_000),
  maxPlayers: z.number().int().min(0).max(10_000),
  queue: z.number().int().min(0).max(10_000).nullable().catch(null),
  version: z.string().transform((s) => s.slice(0, 32)),
  perspective: z.enum(['1PP', '3PP']).nullable().catch(null),
  gameTime: z.string().max(16).nullable().catch(null),
  battlEye: z.boolean().catch(false),
  modded: z.boolean(),
  modIds: z.array(workshopId).max(500).nullable(),
  modsIncomplete: z.boolean().catch(false),
  lastPopulated: z.number().catch(0),
  // Older API versions do not send the flag.
  passwordProtected: z.boolean().nullable().optional().catch(null),
  discord: z
    .object({ code: z.string().regex(/^[A-Za-z0-9-]{2,32}$/), name: z.string().max(100).nullable().catch(null) })
    .nullable()
    .optional()
    .catch(null),
});

/**
 * Checks the server list from the GameHub service before anything uses it. Single broken
 * entries are dropped instead of failing the whole list; a response that is not a list at
 * all throws.
 */
export function parseServerList(raw: unknown): ServerListResponse {
  if (typeof raw !== 'object' || raw === null) throw new Error('Server list has an unexpected format');
  const body = raw as Record<string, unknown>;
  if (!Array.isArray(body['servers'])) throw new Error('Server list has an unexpected format');

  const servers: PublicServer[] = [];
  const seen = new Set<string>();
  for (const entry of body['servers'].slice(0, MAX_SERVERS)) {
    const parsed = publicServer.safeParse(entry);
    if (!parsed.success || seen.has(parsed.data.address)) continue;
    seen.add(parsed.data.address);
    servers.push({ ...parsed.data, passwordProtected: parsed.data.passwordProtected ?? null });
  }

  const modNames: Record<string, string> = {};
  const rawNames = body['modNames'];
  if (typeof rawNames === 'object' && rawNames !== null && !Array.isArray(rawNames)) {
    let count = 0;
    for (const [id, name] of Object.entries(rawNames)) {
      if (++count > MAX_MOD_NAMES) break;
      if (workshopId.safeParse(id).success && typeof name === 'string') modNames[id] = name.slice(0, 200);
    }
  }

  const modSizes: Record<string, number> = {};
  const rawSizes = body['modSizes'];
  if (typeof rawSizes === 'object' && rawSizes !== null && !Array.isArray(rawSizes)) {
    let count = 0;
    for (const [id, size] of Object.entries(rawSizes)) {
      if (++count > MAX_MOD_NAMES) break;
      if (workshopId.safeParse(id).success && typeof size === 'number' && Number.isFinite(size) && size >= 0) modSizes[id] = size;
    }
  }

  const generatedAt = typeof body['generatedAt'] === 'number' && Number.isFinite(body['generatedAt']) ? body['generatedAt'] : 0;
  return { generatedAt, servers, modNames, modSizes };
}

const RUST_MODES = ['vanilla', 'pve', 'hardcore', 'softcore', 'roleplay', 'creative', 'modded', 'premium'] as const;

const rustInfo = z.object({
  lastWipe: z.number().nullable().catch(null),
  wipeCycle: z.enum(['weekly', 'biweekly', 'monthly']).nullable().catch(null),
  teamLimit: z.number().int().min(0).max(1000).nullable().catch(null),
  gatherRate: z.number().min(0).max(100_000).nullable().catch(null),
  modes: z.array(z.string()).max(20).transform((m) => m.filter((x): x is RustServerInfo['modes'][number] => (RUST_MODES as readonly string[]).includes(x))).catch([]),
  region: z.string().regex(/^[A-Z]{2}$/).nullable().catch(null),
  queue: z.number().int().min(0).max(10_000).catch(0),
});

const gameServer = z.object({
  address: publicServer.shape.address,
  queryPort: port,
  name: z.string().transform((s) => s.slice(0, 256)),
  map: z.string().transform((s) => s.slice(0, 64)),
  players: z.number().int().min(0).max(10_000),
  maxPlayers: z.number().int().min(0).max(10_000),
  version: z.string().transform((s) => s.slice(0, 32)),
  lastPopulated: z.number().catch(0),
  rust: rustInfo.optional().catch(undefined),
});

/** Like parseServerList, for games without client mods (`/v1/games/<game>/servers`). */
export function parseGameServerList(raw: unknown): GameServerListResponse {
  if (typeof raw !== 'object' || raw === null) throw new Error('Server list has an unexpected format');
  const body = raw as Record<string, unknown>;
  if (!Array.isArray(body['servers']) || !GAME_IDS.includes(body['game'] as never)) throw new Error('Server list has an unexpected format');
  const servers: GameServer[] = [];
  const seen = new Set<string>();
  for (const entry of body['servers'].slice(0, MAX_SERVERS)) {
    const parsed = gameServer.safeParse(entry);
    if (!parsed.success || seen.has(parsed.data.address)) continue;
    seen.add(parsed.data.address);
    servers.push(parsed.data as GameServer);
  }
  const generatedAt = typeof body['generatedAt'] === 'number' && Number.isFinite(body['generatedAt']) ? body['generatedAt'] : 0;
  return { game: body['game'] as GameServerListResponse['game'], generatedAt, servers };
}
