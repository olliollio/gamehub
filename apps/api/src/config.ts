import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export interface Config {
  steamApiKey: string;
  port: number;
  host: string;
  dataDir: string;
  /** How often the Steam server list is refreshed. */
  listIntervalMs: number;
  /** How long a server's mod list is considered fresh before it is crawled again. */
  modListTtlMs: number;
  /** Servers without players stay listed this long after they were last seen populated. */
  retentionMs: number;
  crawlConcurrency: number;
  /** Postgres connection; without it snapshots are JSON files in dataDir. */
  databaseUrl: string | null;
  /** Folder with the desktop app's update files (`win/latest.yml` …); enables /download/windows. */
  updatesDir: string | null;
  /** Key the seed script sends with its mod lists (secret, in .env); null switches seeding off. */
  seedToken: string | null;
}

const int = (value: string | undefined, fallback: number): number => {
  const n = value ? Number.parseInt(value, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * Reads configuration from the environment. Loaded if present: `.env` in the working directory, and
 * `~/.config/node/.env`, where Mittwald keeps the settings of a Node.js app (outside the web folder).
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  if (env === process.env) {
    for (const file of ['.env', path.join(homedir(), '.config', 'node', '.env')]) if (existsSync(file)) process.loadEnvFile(file);
  }
  const steamApiKey = env['STEAM_API_KEY']?.trim();
  if (!steamApiKey) throw new Error('STEAM_API_KEY is not set (put it into apps/api/.env)');
  return {
    steamApiKey,
    port: int(env['PORT'], 8787),
    host: env['HOST'] ?? '127.0.0.1',
    dataDir: path.resolve(env['DATA_DIR'] ?? 'data'),
    listIntervalMs: int(env['LIST_INTERVAL_SECONDS'], 300) * 1000,
    modListTtlMs: int(env['MOD_LIST_TTL_MINUTES'], 60) * 60_000,
    retentionMs: int(env['RETENTION_DAYS'], 7) * 86_400_000,
    crawlConcurrency: int(env['CRAWL_CONCURRENCY'], 16),
    databaseUrl: env['DATABASE_URL']?.trim() || null,
    seedToken: env['SEED_TOKEN'] && env['SEED_TOKEN'].trim().length >= 24 ? env['SEED_TOKEN'].trim() : null,
    updatesDir: env['UPDATES_DIR']?.trim() ? path.resolve(env['UPDATES_DIR'].trim()) : null,
  };
}
