/**
 * Seed script: reads the mod lists of all DayZ servers from this PC and sends them to the GameHub
 * service, so players start with complete lists even where the service cannot ask servers itself
 * (Mittwald blocks UDP). Run once a day, from the repository root:
 *
 *   npm run seed
 *
 * Needs SEED_TOKEN in apps/api/.env (the same value as in the service's .env). Optional there:
 * SEED_API_URL (default https://gamehub-api.ollio.de), e.g. http://127.0.0.1:8787 for the local API.
 * Takes about 20–30 minutes for ~15,000 listed servers.
 */
import { createSocket } from 'node:dgram';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRequest, decodeDayZRules, parseInfo, queryPlayers, queryRules } from '@gamehub/dayz-core';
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
 * Step 1 asks every server "are you there?" (A2S_INFO) through one UDP socket, like the app's ping
 * sweep: about half of the listed servers are offline at any time. Step 2 reads the mod lists of
 * those that answered, more slowly: every mod list query opens its own socket, and a home router
 * lost most answers (and other traffic) at 30 per second; 8 per second kept them (Workstation, 6 Dec 2026).
 */
const INFO_PER_SECOND = envInt('SEED_INFO_RATE', 100);
const STARTS_PER_SECOND = envInt('SEED_RATE', 8);
const IN_FLIGHT = envInt('SEED_IN_FLIGHT', 16);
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

const hostOf = (s: ListedServer) => s.address.slice(0, s.address.lastIndexOf(':'));

/** Step 1: which servers answer at all, with their password flag. Two passes through one socket. */
async function infoSweep(servers: ListedServer[]): Promise<Map<ListedServer, boolean>> {
  const socket = createSocket('udp4');
  await new Promise<void>((resolve) => socket.bind(0, resolve));
  const byEndpoint = new Map(servers.map((s) => [`${hostOf(s)}:${s.queryPort}`, s]));
  const answered = new Map<ListedServer, boolean>();
  socket.on('error', () => {});
  socket.on('message', (msg, from) => {
    const s = byEndpoint.get(`${from.address}:${from.port}`);
    if (!s || msg.length < 5 || msg.readInt32LE(0) !== -1) return;
    // DayZ answers the first request with a challenge, to be sent back with the request.
    if (msg[4] === 0x41 && msg.length >= 9) return socket.send(buildRequest(0x54, msg.subarray(5, 9)), from.port, from.address);
    if (msg[4] !== 0x49) return;
    try {
      answered.set(s, parseInfo(msg).passwordProtected);
    } catch {
      // broken answer: treated as no answer
    }
  });
  const pass = async (list: ListedServer[], perSecond: number, label: string) => {
    const started = Date.now();
    for (let i = 0; i < list.length; i++) {
      const due = started + (i * 1000) / perSecond;
      if (due > Date.now()) await sleep(due - Date.now());
      socket.send(buildRequest(0x54), list[i]!.queryPort, hostOf(list[i]!));
      if (i % 200 === 0 && process.stdout.isTTY) process.stdout.write(`\r  ${label}: ${i} / ${list.length} asked, ${answered.size} answered   `);
    }
    await sleep(3000);
    process.stdout.write(`\r  ${label}: ${list.length} / ${list.length} asked, ${answered.size} answered   \n`);
  };
  await pass(servers, INFO_PER_SECOND, 'online check 1');
  await pass(
    servers.filter((s) => !answered.has(s)),
    INFO_PER_SECOND / 2,
    'online check 2',
  );
  socket.close();
  return answered;
}

const passwords = new Map<ListedServer, boolean>();

async function read(s: ListedServer, timeoutMs: number): Promise<ModReport | null> {
  const host = hostOf(s);
  const opts = { timeoutMs };
  try {
    const [rules, times] = await Promise.all([
      queryRules(host, s.queryPort, opts),
      s.players >= BOT_CHECK_MIN_PLAYERS ? queryPlayers(host, s.queryPort, opts).catch(() => null) : Promise.resolve(null),
    ]);
    const decoded = decodeDayZRules(rules);
    return {
      address: s.address,
      queryPort: s.queryPort,
      mods: (decoded?.mods ?? []).map((m) => ({ workshopId: m.workshopId, name: m.name })),
      incomplete: decoded?.truncated ?? false,
      passwordProtected: passwords.get(s) ?? null,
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
  // Live progress only in a console; a log file (daily task) gets the final line.
  const progress = setInterval(() => {
    if (!process.stdout.isTTY) return;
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
console.log(`${servers.length} servers${SAMPLE ? ' (sample)' : ''}, ${servers.filter((s) => s.players > 0).length} with players now${DRY ? ', dry run' : ''}. Checking which are online ...`);
const online = await infoSweep(servers);
for (const [s, password] of online) passwords.set(s, password);
const reachable = servers.filter((s) => online.has(s));
console.log(`${reachable.length} online. Reading their mod lists (${STARTS_PER_SECOND}/s, ${IN_FLIGHT} at once) ...`);
const silent = await sweep(reachable, 3000, 'mods 1');
// Lost UDP packets are common: one slower, gentler pass for the servers that did not answer.
const still = silent.length ? await sweep(silent, 6000, 'mods 2') : [];
const minutes = ((Date.now() - t0) / 60_000).toFixed(1);
const populated = servers.filter((s) => s.players > 0).length;
const populatedRead = reachable.filter((s) => s.players > 0 && !still.includes(s)).length;
console.log(`Mod lists read: ${reachable.length - still.length} of ${servers.length} listed, ${reachable.length} online (with players now: ${populatedRead} of ${populated}).`);
console.log(`Done in ${minutes} min. Sent: ${JSON.stringify(totals)}${sendFailures ? `, ${sendFailures} could not be sent` : ''}`);
if (sendFailures) process.exitCode = 1;
