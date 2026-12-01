/**
 * Smoke test of the server-list messages (run `npm run build` first):
 *   node scripts/smoke-list-errors.mjs <outDir>
 * Starts the app three times: with the local API (must be running), with nothing on the
 * API port, and with an API host that does not exist. Throw-away profile, Steamworks off.
 */
import { _electron as electron } from 'playwright-core';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = process.argv[2] ?? path.join(appDir, 'smoke-out');
mkdirSync(outDir, { recursive: true });

async function run(name, apiUrl) {
  const app = await electron.launch({
    args: [appDir],
    cwd: appDir,
    env: { ...process.env, GAMEHUB_API_URL: apiUrl, GAMEHUB_USER_DATA: mkdtempSync(path.join(tmpdir(), 'gamehub-smoke-errors-')), GAMEHUB_DISABLE_STEAMWORKS: '1' },
  });
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1280, height: 820 });
  await win.waitForSelector('text=GAME');
  const dzsa = win.getByRole('dialog', { name: 'Import from DZSA Launcher' });
  if (await dzsa.waitFor({ timeout: 3000 }).then(() => true, () => false)) await dzsa.getByRole('button', { name: 'Not now' }).click();
  await win.locator('nav').getByRole('button', { name: 'Browse', exact: true }).click();
  await win.waitForSelector('text=/players online|press Reload|Try again|cannot read/', { timeout: 30_000 });
  await win.waitForTimeout(800);
  const status = await win.getByText(/players online/).textContent().catch(() => null);
  const notices = await win.locator('div.rounded-md.border').allTextContents();
  // Reload: the spinner must be visible right after the click.
  const reload = win.getByTitle('Reload server list');
  await reload.click();
  const spinnerShown = await reload.locator('.animate-spin').isVisible();
  await win.waitForTimeout(1200);
  await win.screenshot({ path: path.join(outDir, `list-${name}.png`) });
  console.log(JSON.stringify({ name, status, notices: notices.filter((t) => t.length > 20).slice(0, 3), spinnerShown }));
  await app.close();
}

await run('api-up', 'http://127.0.0.1:8787');
await run('api-down', 'http://127.0.0.1:1');
await run('unknown-host', 'https://gamehub-api.invalid');
