/**
 * Seed script: reads the mod lists of all DayZ servers from this PC and sends them to the GameHub
 * service, so players start with complete lists even where the service cannot ask servers itself
 * (Mittwald blocks UDP). Run once a day, from the repository root:
 *
 *   npm run seed
 *
 * Needs SEED_TOKEN in apps/api/.env (the same value as in the service's .env). Optional there:
 * SEED_API_URL (default https://gamehub-api.ollio.de), e.g. http://127.0.0.1:8787 for the local API.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeDayZRules, queryInfo, queryPlayers, queryRules } from '@gamehub/dayz-core';
import type { ModReport } from './reports.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.resolve(here, '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const token = process.env['SEED_TOKEN']?.trim() ?? '';
const api = (process.env['SEED_API_URL']?.trim() || 'https://gamehub-api.ollio.de').replace(/\/+$/, '');
if (token.length < 24) {
  console.error(`SEED_TOKEN is missing in ${envFile} (at least 24 characters, the same as on the server).`);
  process.exit(1);
}

const envInt = (name: string, fallback: number): number => {
  const n = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
/**
 * New servers per second, and at most this many at once. Each server costs a few UDP exchanges;
 * home routers lose answers (and other traffic) when that gets too fast.
 */
const STARTS_PER_SECOND = envInt('SEED_RATE', 30);
const IN_FLIGHT = envInt('SEED_IN_FLIGHT', 64);
/** For tests: only this many servers, picked at random (nothing is sent with SEED_DRY=1). */
const SAMPLE = envInt('SEED_SAMPLE', 0);
const DRY = process.env['SEED_DRY'] === '1';
const BATCH = 200;
/** Servers with fewer players are not checked for bots (as the service's own crawler). */
const BOT_CHECK_MIN_PLAYERS = 8;

interface ListedServer {
  address: string;
  queryPort: number;
  players: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchList(): Promise<ListedServer[]> {
  const res = await fetch(`${api}/v1/servers`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`server list: HTTP ${res.status}`);
  const body = (await res.json()) as { servers?: ListedServer[] };
  return (body.servers ?? []).filter((s) => typeof s.address === 'string' && Number.isInteger(s.queryPort));
}

async function read(s: ListedServer, timeoutMs: number): Promise<ModReport | null> {
  const host = s.address.slice(0, s.address.lastIndexOf(':'));
  const opts = { timeoutMs };
  try {
    const [rules, info, times] = await Promise.all([
      queryRules(host, s.queryPort, opts),
      queryInfo(host, s.queryPort, opts).catch(() => null),
      s.players >= BOT_CHECK_MIN_PLAYERS ? queryPlayers(host, s.queryPort, opts).catch(() => null) : Promise.resolve(null),
    ]);
    const decoded = decodeDayZRules(rules);
    return {
      address: s.address,
      queryPort: s.queryPort,
      mods: (decoded?.mods ?? []).map((m) => ({ workshopId: m.workshopId, name: m.name })),
      incomplete: decoded?.truncated ?? false,
      passwordProtected: info?.passwordProtected ?? null,
      playerTimes: times,
    };
  } catch {
    return null;
  }
}

const totals: Record<string, number> = {};
let sendFailures = 0;

async function send(reports: ModReport[]): Promise<void> {
  if (DRY) {
    totals['dry'] = (totals['dry'] ?? 0) + reports.length;
    return;
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`${api}/v1/servers/mods`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ reports }),
        signal: AbortSignal.timeout(60_000),
      });
      if (res.status === 401 || res.status === 403) throw new Error('token refused');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const counts = (await res.json()) as Record<string, number>;
      for (const [k, v] of Object.entries(counts)) totals[k] = (totals[k] ?? 0) + v;
      return;
    } catch (err) {
      if (attempt === 3) {
        sendFailures += reports.length;
        console.warn(`  could not send ${reports.length} lists: ${(err as Error).message}`);
      } else await sleep(3000 * attempt);
    }
  }
}

/** Queries servers at a steady rate; sends every finished batch right away. */
async function sweep(servers: ListedServer[], timeoutMs: number, label: string): Promise<ListedServer[]> {
  const failed: ListedServer[] = [];
  let outbox: ModReport[] = [];
  const sending: Promise<void>[] = [];
  let done = 0;
  let inFlight = 0;
  const started = Date.now();
  const progress = setInterval(() => {
    process.stdout.write(`\r  ${label}: ${done} / ${servers.length} servers, ${failed.length} without answer   `);
  }, 1000);
  const running: Promise<void>[] = [];
  for (let i = 0; i < servers.length; i++) {
    while (inFlight >= IN_FLIGHT) await sleep(20);
    const due = started + (i * 1000) / STARTS_PER_SECOND;
    if (due > Date.now()) await sleep(due - Date.now());
    const s = servers[i]!;
    inFlight++;
    running.push(
      read(s, timeoutMs).then((r) => {
        inFlight--;
        done++;
        if (!r) return void failed.push(s);
        outbox.push(r);
        if (outbox.length >= BATCH) {
          sending.push(send(outbox));
          outbox = [];
        }
      }),
    );
  }
  await Promise.all(running);
  if (outbox.length) sending.push(send(outbox));
  await Promise.all(sending);
  clearInterval(progress);
  process.stdout.write(`\r  ${label}: ${done} / ${servers.length} servers, ${failed.length} without answer   \n`);
  return failed;
}

const t0 = Date.now();
console.log(`GameHub seed: ${api}`);
let servers = (await fetchList()).sort((a, b) => b.players - a.players);
if (SAMPLE) {
  for (let i = servers.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [servers[i], servers[j]] = [servers[j]!, servers[i]!];
  }
  servers = servers.slice(0, SAMPLE);
}
console.log(`${servers.length} servers${SAMPLE ? ' (sample)' : ''}, ${servers.filter((s) => s.players > 0).length} with players now. ${STARTS_PER_SECOND}/s, ${IN_FLIGHT} at once${DRY ? ', dry run' : ''}. Reading their mod lists ...`);
const silent = await sweep(servers, 3000, 'pass 1');
// Lost UDP packets are common: one slower, gentler pass for the servers that did not answer.
const still = silent.length ? await sweep(silent, 6000, 'pass 2') : [];
const minutes = ((Date.now() - t0) / 60_000).toFixed(1);
const populated = servers.filter((s) => s.players > 0).length;
const populatedSilent = still.filter((s) => s.players > 0).length;
console.log(`Answered: ${servers.length - still.length} of ${servers.length} (with players now: ${populated - populatedSilent} of ${populated}).`);
console.log(`Done in ${minutes} min. Sent: ${JSON.stringify(totals)}${sendFailures ? `, ${sendFailures} could not be sent` : ''}`);
if (sendFailures) process.exitCode = 1;
