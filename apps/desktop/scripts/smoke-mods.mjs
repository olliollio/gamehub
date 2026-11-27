/**
 * Smoke test of the Mods page and the download manager (run `npm run build` first):
 *   node scripts/smoke-mods.mjs
 * Uses a throw-away profile, Steamworks disabled and simulated Workshop downloads
 * (GAMEHUB_FAKE_WORKSHOP), so nothing is subscribed, downloaded or removed for real.
 * Reads the real Steam libraries for the installed mod list. Screenshots go to ./smoke-out.
 */
import { _electron as electron } from 'playwright-core';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(appDir, 'smoke-out');
mkdirSync(outDir, { recursive: true });

const app = await electron.launch({
  args: [appDir],
  cwd: appDir,
  env: {
    ...process.env,
    GAMEHUB_USER_DATA: mkdtempSync(path.join(tmpdir(), 'gamehub-smoke-mods-')),
    GAMEHUB_DISABLE_STEAMWORKS: '1',
    GAMEHUB_FAKE_WORKSHOP: '1',
  },
});
const errors = [];
const win = await app.firstWindow();
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await win.setViewportSize({ width: 1280, height: 820 });
await win.waitForSelector('text=GAME');
// The first start offers a DZSA Launcher import when one is installed; decline it.
const dzsa = win.getByRole('dialog', { name: 'Import from DZSA Launcher' });
if (await dzsa.waitFor({ timeout: 3000 }).then(() => true, () => false)) await dzsa.getByRole('button', { name: 'Not now' }).click();
const shot = (name) => win.screenshot({ path: path.join(outDir, `mods-${name}.png`) });

await win.locator('nav').getByRole('button', { name: 'Mods', exact: true }).click();
await win.waitForSelector('text=/\\d+ mods · /', { timeout: 60_000 });
await win.waitForTimeout(500);
await shot('page');

const overview = await win.evaluate(() => window.gamehub.getModOverview());
const ids = overview.mods.filter((m) => m.installed).map((m) => m.workshopId);
console.log(`overview: ${overview.mods.length} mods, ${ids.length} installed, attention ${overview.mods.filter((m) => m.attention).length}`);

// Queue three normal downloads, then a "join" download that must jump ahead.
const picked = ids.slice(0, 3);
const extra = ids[3];
await win.evaluate((list) => window.gamehub.queueModDownloads(list), picked);
await win.waitForTimeout(2500);
if (extra) await win.evaluate((id) => window.gamehub.downloadMods([id]), extra);
await win.waitForTimeout(1500);
const queue = await win.evaluate(() => window.gamehub.getDownloadQueue());
console.log('queue', JSON.stringify(queue.items.map((i) => [i.workshopId, i.state, i.priority, i.bytesDone])));
await shot('downloading');
await win.getByTitle('Open the download manager').click();
await win.waitForSelector('role=dialog[name="Downloads"]');
await win.waitForTimeout(800);
await shot('download-manager');
await win.keyboard.press('Escape');

// File check on everything installed.
const checks = await win.evaluate((list) => window.gamehub.checkMods(list), ids);
const broken = checks.filter((c) => !c.ok);
console.log(`checked ${checks.length}, problems ${broken.length}`, JSON.stringify(broken.slice(0, 5)));

// Selection bar and the unsubscribe confirmation (cancelled).
const boxes = win.locator('tbody input[type=checkbox]');
await boxes.nth(0).check();
await boxes.nth(1).check();
await shot('selection');
await win.getByRole('button', { name: /^Unsubscribe \(2\)$/ }).click();
await win.waitForSelector('role=dialog[name="Unsubscribe"]');
await shot('unsubscribe-confirm');
await win.getByRole('button', { name: 'Cancel' }).click();

await win.getByRole('button', { name: /Unused 90\+ days/ }).click();
await win.waitForTimeout(300);
await shot('filter-unused');

// Wait for the simulated downloads to finish.
const deadline = Date.now() + 120_000;
let finalQueue = queue;
while (Date.now() < deadline) {
  finalQueue = await win.evaluate(() => window.gamehub.getDownloadQueue());
  if (finalQueue.active + finalQueue.queued === 0) break;
  await win.waitForTimeout(1000);
}
console.log('final', JSON.stringify(finalQueue.items.map((i) => [i.workshopId, i.state, i.kind])));
await win.getByRole('button', { name: /^All \d+$/ }).click();
await shot('after-downloads');

await win.getByRole('button', { name: /^Status/ }).click();
await win.waitForTimeout(300);
await shot('sorted-status');

// Optional: a modded server's detail panel, sorted, with a (simulated) download running.
const address = process.argv[2];
if (address) {
  await win.locator('nav').getByRole('button', { name: 'My servers' }).click();
  await win.locator('#address').fill(address);
  await win.getByRole('button', { name: 'Go' }).click();
  await win.waitForSelector('text=/Mod \\(\\d+\\)/', { timeout: 20_000 });
  await win.getByRole('button', { name: /^Status/ }).click();
  await win.waitForTimeout(300);
  await shot('server-sorted-status');
  const dl = win.getByRole('button', { name: /^Download \d+ mod/ });
  if (await dl.count()) {
    await dl.click();
    await win.waitForTimeout(3500);
    await shot('server-downloading');
  }
}

await app.close();
if (errors.length) {
  console.error('renderer errors:', errors);
  process.exit(1);
}
console.log('ok, screenshots in', outDir);
