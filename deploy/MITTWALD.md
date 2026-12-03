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
- Start command (entrypoint): `node gamehub-api.mjs`

`/html` may also be served on ollio.de by the existing web app, so put a `.htaccess` with
`Require all denied` into `/html/gamehub-api` (blocks ollio.de/gamehub-api/...; the Node.js app
itself is not affected). The Steam key never goes into this folder (next step).

## 3. Settings (Steam key)

Mittwald reads the app's settings from `~/.config/node/.env` (outside the web folders). The service
also reads this file itself. Content:

```ini
STEAM_API_KEY=...        # from steamcommunity.com/dev/apikey, never in the repository
HOST=0.0.0.0
TRUST_PROXY=1            # Mittwald's front server sets X-Forwarded-For (rate limit per player)
SERVE_UPDATES=1          # no Caddy here: the service serves updates/win/ itself
UPDATES_DIR=updates
```

`PORT` is set by Mittwald and must not be set by hand.

## 4. Upload and start

Upload `gamehub-api.mjs` into the installation folder (SFTP) and create the folder `updates/win`
next to it. Then restart the app over SSH:

```bash
mittnitectl job restart
mittnitectl job status
mittnitectl job logs     # crawler and API log
```

Same for every new version of the service: upload the file, restart.

## 5. Domain

Domains → add the subdomain `gamehub-api.ollio.de` → target: the Node.js app. TLS certificate:
Let's Encrypt (mStudio does it). Check: https://gamehub-api.ollio.de/health shows the server count
after a few minutes, and `withModList` grows (mod lists are read from the game servers over UDP).

## 6. Installer and updates

GitHub → Actions → **GameHub release** → Run workflow with the address `https://gamehub-api.ollio.de`
(or the repository variable `GAMEHUB_RELEASE_API_URL`). Download the artifact `gamehub-release` and
upload into `updates/win/` of the app folder, **installer first, `latest.json` last**. The download
button on the website and the updater in installed copies pick it up right away.

## 7. Website

```bash
cd website
npm install
npm run build:ollio     # base path /gamehub, download button points to gamehub-api.ollio.de
```

Upload the **content** of `website/dist/` into `html/gamehub` (SFTP). Nothing else in `html/` is touched.
