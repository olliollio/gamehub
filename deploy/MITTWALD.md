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
  GAMES=dayz,rust,7dtd     # Rust and 7 Days to Die lists come from Steam's web API alone (no UDP needed)
  ```
- `.env` with `STEAM_API_KEY=...` (a copy of the local `apps/api/.env`, never in the repository)
  and `SEED_TOKEN=...` (key of the seed script, see section 7), optionally `RUSTMAPS_API_KEY=...`
  (free key from rustmaps.com: map pictures in the Rust details column; without it the app shows
  only the pictures servers link themselves; `RUSTMAPS_GENERATE_PER_DAY` caps new maps RustMaps
  renders for us, default 40), optionally `STATS_KEY=...` (at least 24 random characters: turns on
  the private download counter at `https://<api address>/v1/stats?key=<STATS_KEY>`; only numbers
  are stored, no IP addresses). The service also reads
  `~/.config/node/.env` if that exists.

`PORT` is set by Mittwald and must not be set by hand.

Server regions (region filter in the app): the service downloads DB-IP's free city database
(a large file, read as a stream once a month over HTTPS) and keeps only a small region table in
`data/geo-regions.bin`. Nothing is needed in the settings; `GEOIP=0` turns it off. The log shows
`[geo] ... ranges from DB-IP` once it has a table.

Upload into `/html/gamehub-api` (SFTP, e.g. Cyberduck): `gamehub-api.mjs`, `settings.env`, `.env`,
`.htaccess` (`Require all denied`) and the empty folder `updates/win`.

## 4. Start

Configuration → start command: `node --env-file=settings.env gamehub-api.mjs`. Changing the start
command restarts the app. For a new version of the service: upload the file, then restart, e.g. over
SSH (`mittnitectl job restart`, `mittnitectl job status`, `mittnitectl job logs`).

## 5. Domain

Domains → add the subdomain `gamehub-api.ollio.de` → target: the Node.js app. TLS certificate:
Let's Encrypt (mStudio does it). Check: https://gamehub-api.ollio.de/health shows the server count
after a few minutes. Outgoing UDP to the game servers is blocked on Mittwald (seen 3 Dec 2026), so
the service cannot read mod lists itself: the players' apps and the seed script send them (section 7).
`withModList` in `/health` shows how many servers have one.

## 6. Installer and updates

GitHub Actions is not available on the current account, so the release is built on Olli's
Workstation with `npm run dist:release -w @gamehub/desktop` and these settings:

- `GAMEHUB_RELEASE_API_URL=https://app.gamehubdb.io` (baked into the app: updates and share links, see app-vps/README.md)
- `GAMEHUB_DOWNLOAD_URL=https://gamehub-api.ollio.de` (where this installer is uploaded, written into latest.json)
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

## 7. Mod lists without UDP (players' apps + seed script)

- The app reads a server's mods whenever it opens its details (and before a join), and in the
  background up to 800 servers per list load that the service has no list for, or only one older
  than 12 hours (3 per second, after the ping sweep, never while DayZ runs). It sends what it read to
  `POST /v1/servers/mods`; this PC's own list shows it at once.
- The service checks every report: the server must be in Steam's list with the same query port; mod
  ids must be Workshop ids; a list with mods only for servers Steam marks as modded (and vice versa);
  at most 3,000 entries per player network per hour. A single player can fill a missing list or one
  nobody confirmed for 6 hours; a different list replaces a fresh one only when a second network
  reports the same. Lists only players sent are dropped again when Steam does not know one of their
  mods. Player IP addresses are not stored (only a salted hash of the network, in memory).
- Seed script: on a PC with UDP (Olli's Workstation), `npm run seed` in the repository root reads all
  listed servers (about 20–30 min: first a quick online check, then the mod lists of the servers that answered, 8 per second) and sends them with `SEED_TOKEN` from `apps/api/.env`; the service
  takes these lists as they are. Once a day keeps the list complete: `deploy/seed-taeglich.ps1 -Einrichten` (copied next to the `gamehub` folder) registers a daily Windows task that catches up after the PC was off and waits while DayZ runs. `SEED_API_URL` there points it
  at another service (default `https://gamehub-api.ollio.de`).

