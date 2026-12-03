# Test phase on Mittwald (ollio.de)

Until GameHub has its own VPS (see README.md in this folder), the test version runs on Olli's
Mittwald hosting (mStudio). No Docker and no Postgres there, so:

| What | Where | Address |
| --- | --- | --- |
| Website | static files in the folder `html/gamehub` (served by the existing "Webs" app) | https://ollio.de/gamehub/ |
| Server list service (`apps/api`) | its own mStudio app of type **Node.js**, linked to a subdomain | https://gamehub-api.ollio.de |
| Installer + update files | inside the Node.js app's folder, `updates/win/`, served by the service itself | https://gamehub-api.ollio.de/updates/win/... |

State lives in JSON files (`data/` in the app folder) instead of Postgres. It rebuilds from Steam
within an hour, so nothing there needs a backup.

## 1. Build the service

```bash
npm ci
npm run api:bundle      # writes apps/api/bundle/gamehub-api.mjs (one file, all dependencies inside)
```

The server needs only Node.js (20.12 or newer), no `npm install`.

## 2. Create the app in mStudio

Apps → create app → **Node.js**.

- Name: `GameHub API`
- Installation folder: `gamehub-api` (mStudio puts every app under `/html/`, so `/html/gamehub-api`)
- Start command (entrypoint): `node gamehub-api.mjs` (changed in step 4)

`/html` may also be served on ollio.de by the existing web app, so the folder gets a `.htaccess`
with `Require all denied` (blocks ollio.de/gamehub-api/...; the Node.js app itself is not affected).

## 3. Settings and upload

mStudio has no field for environment variables, so the settings are two files in the app folder:

- `settings.env` (no secrets):
  ```ini
  HOST=0.0.0.0
  TRUST_PROXY=1            # Mittwald's front server sets X-Forwarded-For (rate limit per player)
  SERVE_UPDATES=1          # no Caddy here: the service serves updates/win/ itself
  UPDATES_DIR=updates
  MOD_CRAWL=0              # Mittwald blocks outgoing UDP, so the service cannot read mod lists
  ```
- `.env` with `STEAM_API_KEY=...` (a copy of the local `apps/api/.env`, never in the repository).
  The service also reads `~/.config/node/.env` if that exists.

`PORT` is set by Mittwald and must not be set by hand.

Upload into `/html/gamehub-api` (SFTP, e.g. Cyberduck): `gamehub-api.mjs`, `settings.env`, `.env`,
`.htaccess` (`Require all denied`) and the empty folder `updates/win`.

## 4. Start

Configuration → start command: `node --env-file=settings.env gamehub-api.mjs`. Changing the start
command restarts the app. For a new version of the service: upload the file, then restart, e.g. over
SSH (`mittnitectl job restart`, `mittnitectl job status`, `mittnitectl job logs`).

## 5. Domain

Domains → add the subdomain `gamehub-api.ollio.de` → target: the Node.js app. TLS certificate:
Let's Encrypt (mStudio does it). Check: https://gamehub-api.ollio.de/health shows the server count
after a few minutes. `withModList` stays 0 on Mittwald: outgoing UDP to the game servers is blocked
(seen 3 Dec 2026), so the list has no mod badges and the app reads a server's mods when it is opened.

## 6. Installer and updates

GitHub Actions is not available on the current account, so the release is built on Olli's
Workstation with `npm run dist:release -w @gamehub/desktop` and these settings:

- `GAMEHUB_RELEASE_API_URL=https://gamehub-api.ollio.de` (baked into the app: server list and updates)
- `TAURI_SIGNING_PRIVATE_KEY` = path of `gamehub-updater.key`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
  (both from the key backup, never in the repository)

The Workstation's network is too slow for Tauri's own download of NSIS from GitHub; unpacking
`nsis-3.13.zip` into `%LOCALAPPDATA%\tauri\` (giving `NSIS-3.13\`) beforehand avoids it.

Upload `apps/desktop/release/GameHub-Setup-<version>.exe` and `latest.json` into `updates/win/` of the
app folder, **installer first, `latest.json` last**. The download button on the website and the
updater in installed copies pick it up right away. For an update, raise `version` in
`apps/desktop/src-tauri/tauri.conf.json` first.

## 7. Website

```bash
cd website
npm install
npm run build:ollio     # base path /gamehub, download button points to gamehub-api.ollio.de
```

Upload the **content** of `website/dist/` into `html/gamehub` (SFTP). Nothing else in `html/` is touched.
