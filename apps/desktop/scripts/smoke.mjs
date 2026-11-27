/**
 * Smoke test of the built app (run `npm run build` first):
 *   node scripts/smoke.mjs [server-address]
 * Starts Electron with a throw-away profile and Steamworks disabled, walks through
 * the three pages, optionally queries a live server, and saves screenshots to ./smoke-out.
 */
import { _electron as electron } from 'playwright-core';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(appDir, 'smoke-out');
mkdirSync(outDir, { recursive: true });
const address = process.argv[2];

const app = await electron.launch({
  args: [appDir],
  cwd: appDir,
  env: {
    ...process.env,
    GAMEHUB_USER_DATA: mkdtempSync(path.join(tmpdir(), 'gamehub-smoke-')),
    GAMEHUB_DISABLE_STEAMWORKS: '1',
  },
});
const errors = [];
const win = await app.firstWindow();
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await win.setViewportSize({ width: 1280, height: 820 });
await win.waitForSelector('text=GAME');

const shot = (name) => win.screenshot({ path: path.join(outDir, `${name}.png`) });

// First start: DZSA welcome dialog appears when DZSA Launcher is installed (imports into the temp profile only).
const dzsaDialog = win.getByRole('dialog', { name: 'Import from DZSA Launcher' });
if (await dzsaDialog.isVisible({ timeout: 3000 }).catch(() => false)) {
  await win.waitForTimeout(300);
  await shot('dzsa-welcome');
  const t = Date.now();
  await win.getByRole('button', { name: 'Import servers' }).click();
  await win.waitForSelector('text=Import finished', { timeout: 120_000 });
  console.log('dzsa import took', Date.now() - t, 'ms');
  await shot('dzsa-done');
  await win.getByRole('button', { name: 'Show my servers' }).click();
  await win.waitForTimeout(1500);
  await shot('dzsa-my-servers');
  await win.getByRole('button', { name: 'Import from DZSA Launcher' }).click();
  await win.waitForSelector('text=Servers already in GameHub are kept', { timeout: 5000 });
  await shot('dzsa-reopen');
  await win.getByRole('button', { name: 'Cancel' }).click();
}

// Browse (needs the API on GAMEHUB_API_URL or 127.0.0.1:8787)
await win.getByRole('button', { name: 'Browse' }).click();
await win.waitForSelector('text=players online', { timeout: 30_000 }).catch(() => {});
await win.waitForSelector('text=/Measuring ping|Refining ping/', { timeout: 10_000 }).catch(() => {});
await shot('browse-measuring');
await win.waitForSelector('text=/Measuring ping|Refining ping/', { state: 'detached', timeout: 150_000 }).catch(() => {});
await win.waitForTimeout(300);
await shot('browse');
const pingTiming = await win.evaluate(async () => {
  const list = await window.gamehub.listServers();
  if (!list.ok) return null;
  const out = [];
  for (const s of list.value.servers.slice(0, 5)) {
    const t = performance.now();
    const ms = await window.gamehub.pingServer(s.address, s.queryPort);
    out.push({ address: s.address, ms, tookMs: Math.round(performance.now() - t) });
  }
  return out;
});
console.log('single ping timing', JSON.stringify(pingTiming));
await win.locator('[title="Refresh this server"]').first().click();
await win.waitForTimeout(300);
await shot('row-refreshing');
await win.waitForTimeout(4000);
await win.getByRole('button', { name: 'All maps' }).click();
await win.keyboard.type('n');
await win.waitForTimeout(200);
await shot('map-picker');
await win.keyboard.press('Escape');
const firstRow = win.locator('section ul li [role=button]').first();
if (await firstRow.count()) {
  await firstRow.click();
  await win.waitForSelector('text=Join server', { timeout: 30_000 }).catch(() => {});
  await win.waitForTimeout(300);
  await shot('browse-detail');
}

// Launch overlay: pick a vanilla server and join with the launcher stubbed out in main,
// so the test never starts DayZ.
await app.evaluate(({ ipcMain }) => {
  ipcMain.removeHandler('gamehub:joinServer');
  ipcMain.handle('gamehub:joinServer', () => ({ ok: true, value: { launchedMods: 0 } }));
});
if (await win.getByTitle('Close').count()) await win.getByTitle('Close').first().click();
await win.locator('select').nth(1).selectOption('vanilla');
const vanilla = win.locator('section ul li [role=button]').first();
if (await vanilla.count()) {
  await vanilla.click();
  await win.waitForSelector('text=Join server', { timeout: 30_000 }).catch(() => {});
  const join = win.getByRole('button', { name: 'Join server' });
  if (await join.isEnabled()) {
    await join.click();
    await win.waitForSelector('text=Game is starting', { timeout: 5_000 });
    await win.waitForTimeout(400);
    await shot('launch-overlay');
    await win.locator('[role=dialog] button').click();
    await win.waitForSelector('[role=dialog]', { state: 'detached' });
  }
}
await win.locator('select').nth(1).selectOption('all');

// First start without a DayZ path lands on Settings; with auto-detection it lands on Servers.
await win.getByRole('button', { name: 'Settings' }).click();
await win.waitForSelector('text=Game folders');
await win.waitForTimeout(500);
await shot('settings');

await win.getByRole('button', { name: 'Mods' }).click();
await win.waitForSelector('text=Installed mods');
await win.waitForSelector('table', { timeout: 60_000 });
await shot('mods');

await win.getByRole('button', { name: 'My servers' }).click();
await win.waitForSelector('text=Direct connect');
if (address) {
  await win.fill('#address', address);
  await win.getByRole('button', { name: 'Go' }).click();
  await win.waitForSelector('text=Join server', { timeout: 30_000 });
  await win.waitForTimeout(300);
}
await shot('servers');

// Security checks: the renderer has no Node access and cannot navigate away.
const probe = await win.evaluate(() => ({
  hasRequire: typeof (globalThis).require !== 'undefined',
  hasProcess: typeof (globalThis).process !== 'undefined',
  apiKeys: Object.keys(window.gamehub ?? {}).length,
}));
await win.evaluate(() => {
  window.location.href = 'https://example.com/';
});
await win.waitForTimeout(500);
const stillLocal = !win.url().startsWith('https://example.com');

await app.close();
console.log(JSON.stringify({ probe, stillLocal, errors, screenshots: outDir }, null, 2));
if (probe.hasRequire || probe.hasProcess || !stillLocal || errors.length) process.exit(1);
