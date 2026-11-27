/**
 * Smoke test of profiles, setup check and Direct Connect discovery (run `npm run build` first):
 *   node scripts/smoke-play.mjs
 * Uses a throw-away profile and a fake Documents folder with two DayZ profiles, so copying a
 * profile never touches the real one. Screenshots go to ./smoke-out.
 */
import { _electron as electron } from 'playwright-core';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(appDir, 'smoke-out');
mkdirSync(outDir, { recursive: true });

const docs = mkdtempSync(path.join(tmpdir(), 'gamehub-docs-'));
mkdirSync(path.join(docs, 'DayZ'));
writeFileSync(path.join(docs, 'DayZ', 'Survivor_settings.DayZProfile'), 'version=1;\nplayerName="Survivor";\n');
writeFileSync(path.join(docs, 'DayZ', 'Survivor.dayz_preset_User.xml'), '<keys/>');
mkdirSync(path.join(docs, 'DayZ Other Profiles', 'Bandit'), { recursive: true });
writeFileSync(path.join(docs, 'DayZ Other Profiles', 'Bandit', 'Bandit_settings.DayZProfile'), 'version=1;');

const app = await electron.launch({
  args: [appDir],
  cwd: appDir,
  env: {
    ...process.env,
    GAMEHUB_USER_DATA: mkdtempSync(path.join(tmpdir(), 'gamehub-smoke-play-')),
    GAMEHUB_DOCUMENTS_DIR: docs,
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
const shot = (name) => win.screenshot({ path: path.join(outDir, `play-${name}.png`), fullPage: true });
const nav = (name) => win.locator('nav').getByRole('button', { name, exact: true }).click();

// Settings: setup check, profile picker, copying a profile.
await nav('Settings');
await win.waitForSelector('text=/Everything is ready|Steam|DayZ/', { timeout: 20_000 });
await win.waitForSelector('select[aria-label="DayZ profile"] option:has-text("Bandit")', { state: 'attached', timeout: 10_000 });
await win.waitForTimeout(500);
await shot('settings');
const status = await win.evaluate(() => window.gamehub.getSetupStatus());
console.log('setup problems:', status.problems.map((p) => p.code).join(', ') || 'none');

await win.selectOption('select[aria-label="DayZ profile"]', 'Survivor');
await win.getByPlaceholder('New in-game name').last().fill('Medic');
await win.getByRole('button', { name: 'Copy profile' }).click();
await win.waitForSelector('text=Created "Medic"');
const copied = existsSync(path.join(docs, 'DayZ Other Profiles', 'Medic', 'Medic.dayz_preset_User.xml'));
console.log('profile copied with keybinds:', copied);
await win.getByRole('button', { name: 'Save', exact: true }).click();
await win.getByText('Windowed mode').click();
await win.getByRole('button', { name: 'Save', exact: true }).click();
const settings = await win.evaluate(() => window.gamehub.getSettings());
console.log('saved profile:', settings.profileName, 'windowed:', settings.windowed);
await shot('settings-after-copy');

// My servers: Direct Connect with servers on this PC and (optionally) the network.
await nav('My servers');
await win.waitForSelector('text=/No DayZ server running on this PC|This PC/', { timeout: 20_000 });
await shot('direct-connect');
await win.getByText('Scan home network').click();
await win.waitForSelector('text=/No server answered|LAN/', { timeout: 20_000 });
await shot('direct-connect-lan');
const local = await win.evaluate(() => window.gamehub.discoverLocalServers(true));
console.log('local servers:', JSON.stringify(local.map((s) => [s.address, s.source, s.name])));

await app.close();
if (errors.length) {
  console.error('renderer errors:', errors);
  process.exit(1);
}
if (!copied || settings.profileName !== 'Medic' || !settings.windowed) process.exit(1);
console.log('ok, screenshots in', outDir);
