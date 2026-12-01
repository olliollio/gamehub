/**
 * Smoke test of the Browse filters and server notes (run `npm run build` first, API running):
 *   GAMEHUB_API_URL=http://127.0.0.1:8787 node scripts/smoke-browse.mjs
 * Throw-away profile, Steamworks off. Screenshots go to ./smoke-out.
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
  env: { ...process.env, GAMEHUB_USER_DATA: mkdtempSync(path.join(tmpdir(), 'gamehub-smoke-browse-')), GAMEHUB_DISABLE_STEAMWORKS: '1' },
});
const errors = [];
const win = await app.firstWindow();
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await win.setViewportSize({ width: 1280, height: 820 });
await win.waitForSelector('text=GAME');
const dzsa = win.getByRole('dialog', { name: 'Import from DZSA Launcher' });
if (await dzsa.waitFor({ timeout: 3000 }).then(() => true, () => false)) await dzsa.getByRole('button', { name: 'Not now' }).click();
const shot = (name) => win.screenshot({ path: path.join(outDir, `browse-${name}.png`) });
const count = async () => Number((await win.getByText(/^\d+ servers · /).textContent()).match(/^(\d+)/)[1]);

await win.locator('nav').getByRole('button', { name: 'Browse', exact: true }).click();
await win.waitForSelector('text=/players online/', { timeout: 30_000 });
const all = await count();

const list = await win.evaluate(() => window.gamehub.listServers());
const servers = list.ok ? list.value.servers : [];
console.log(`servers ${servers.length}, password known ${servers.filter((s) => s.passwordProtected !== null).length}, with password ${servers.filter((s) => s.passwordProtected).length}`);

await win.getByRole('button', { name: 'No password' }).click();
const noPw = await count();
await win.getByRole('button', { name: 'No password' }).click();

await win.locator('select').filter({ hasText: 'Any players' }).selectOption('30');
const min30 = await count();
await win.locator('select').filter({ hasText: 'Any players' }).selectOption('0');

// The mod picker: open, scroll the list, search, pick the first match with Enter.
await win.getByLabel('Only servers with this mod').click();
const modList = win.getByRole('listbox', { name: 'Mods' });
await modList.evaluate((el) => (el.scrollTop = el.scrollHeight));
const scrolled = await modList.evaluate((el) => el.scrollTop > 0);
await shot('mod-picker');
// Spaces, dashes and underscores do not matter: "community framework" finds "CommunityFramework"-style names.
await win.getByPlaceholder('Search mod name or Workshop id').fill('community frame work');
const looseHits = await modList.locator('li[data-index]').count();
if (looseHits === 0) errors.push('loose mod search found nothing');
await win.getByPlaceholder('Search mod name or Workshop id').fill('Expansion');
await win.keyboard.press('Enter');
await win.waitForTimeout(300);
const expansion = await count();
await shot('needs-mod');
console.log(`all ${all}, hide password ${noPw}, 30+ players ${min30}, needs first "Expansion" mod ${expansion}, list scrolls ${scrolled}`);
await win.getByTitle('Clear the mod filter').click();
if (!scrolled) errors.push('mod list does not scroll');

// Note on the first server.
await win.locator('div[role=button]').first().click();
await win.waitForSelector('text=Your note', { timeout: 20_000 });
await win.getByPlaceholder(/Only you see this/).fill('Base near Zelenogorsk');
await win.getByPlaceholder(/Only you see this/).blur();
await win.waitForTimeout(500);
const settings = await win.evaluate(() => window.gamehub.getSettings());
console.log('notes', JSON.stringify(settings.notes));
await shot('note');

await app.close();
if (errors.length) {
  console.error('renderer errors:', errors);
  process.exit(1);
}
const ok = noPw <= all && min30 < all && expansion > 0 && expansion < all && Object.values(settings.notes).includes('Base near Zelenogorsk');
if (!ok) process.exit(1);
console.log('ok, screenshots in', outDir);
