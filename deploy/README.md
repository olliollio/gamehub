# GameHub server (VPS)

Everything GameHub needs online runs here with Docker:

| Container | What it does |
| --- | --- |
| `api` | Server list service (`apps/api`): Steam list, DayZ mod-list crawler, `/v1/...` API. Holds the Steam Web API key, so it never ships inside the app. |
| `db` | Postgres 17: server state across restarts, hourly player statistics. Not reachable from outside. |
| `web` | Caddy: HTTPS with automatic Let's Encrypt certificates, forwards the API, serves update files (`/updates/win/`) and the download page (`/`). |

Only ports 80 and 443 are open to the internet (plus SSH for you).

## First setup

1. **Server:** any Linux VPS with 1 vCPU, 1 GB RAM and 10 GB disk is enough. Install Docker with the compose plugin (`curl -fsSL https://get.docker.com | sh`).
2. **Domain:** point an A record (and AAAA, if the server has IPv6) of the chosen domain to the server's IP.
3. **Firewall:** allow 22, 80 and 443, nothing else, e.g. `ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw enable`.
4. **Code and settings:**
   ```bash
   git clone https://github.com/olliollio/gamehub.git /opt/gamehub
   cd /opt/gamehub/deploy
   cp .env.example .env
   nano .env            # domain, email, Steam key, database password (openssl rand -hex 24)
   chmod 600 .env
   ```
5. **Start:** `docker compose up -d --build`
6. **Check:** `https://<domain>/health` shows the server count after a few minutes; `docker compose logs -f api` shows the crawler.

## Where the app gets its server list

Since 0.1.6 the app reads the DayZ server list from **LauncherDB** (`https://api.gamehubdb.io/v1/servers`, public, no key) and falls back to this service's `/v1/servers` when LauncherDB does not answer (it then retries LauncherDB after 10 minutes). Mod lists the app reads itself go to both. Everything else stays on this service: updates (`/updates/win/`), share links (`/s/…`) and the download page. So this service must keep running.

- Other list address in a build: set `GAMEHUB_RELEASE_LIST_URL` when building (`off` = only this service).
- Development: `GAMEHUB_LIST_URL` works the same way; `GAMEHUB_LIST_URL=off npm run dev` tests against the local API only.
- Player history in the server details (DayZ, SCUM, Project Zomboid, ARK): public too, `/v1/servers/{id}/history?game=<game>&days=7`, asked by the app itself at most every 10 minutes per server.
- LauncherDB's API key (its other endpoints) is never built into the app: anything in the installer can be extracted. Use it only from this service.
- LauncherDB's regions come from IPinfo: the app shows "IP address data powered by IPinfo" next to the region filter and in Settings.

## Release builds of the app

The app (apps/desktop) is built on Windows with the server address baked in; installed builds use it for the server list and for updates. Every release is signed with GameHub's update key, and installed copies only accept updates carrying that signature. **If the key or its password is lost, existing installs can no longer be updated** (players would have to download GameHub again), so keep a backup of both.

The easy way: on GitHub, Actions → **GameHub release** → Run workflow (enter the server address, or store it once as the repository variable `GAMEHUB_RELEASE_API_URL`). The key is stored there as the secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`; the run's artifact `gamehub-release` holds both files to upload. The backup of the key lives in `GameHub-Updateschluessel` in Olli's user folder on the PC "Alien" (and on his backup medium).

By hand on Windows:

```powershell
cd apps/desktop
$env:GAMEHUB_RELEASE_API_URL = "https://<domain>"
$env:TAURI_SIGNING_PRIVATE_KEY = "<path to gamehub-updater.key>"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<its password>"
npm run dist:release
```

This writes `apps/desktop/release/GameHub-Setup-<version>.exe` and `latest.json`.

## Shipping an update

1. Raise `version` in `apps/desktop/src-tauri/tauri.conf.json` (e.g. `0.1.0` → `0.2.0`), then build as above.
2. Upload both files to `/opt/gamehub/deploy/updates/win/` on the server, **installer first, `latest.json` last** (the app reads `latest.json` and then downloads the installer it names):
   ```powershell
   scp apps/desktop/release/GameHub-Setup-0.2.0.exe root@<server>:/opt/gamehub/deploy/updates/win/
   scp apps/desktop/release/latest.json root@<server>:/opt/gamehub/deploy/updates/win/
   ```
3. Running copies of GameHub find it within a few hours (or at the next start), download it in the background, check its signature and install it when closed or when the player presses "Restart to update". The download page links the new version right away.

Keep the previous installer in the folder for a few days; people who downloaded `latest.json` a moment earlier may still ask for it.

Installers are not code-signed with a Windows certificate yet, so Windows SmartScreen warns on the first install; updates install without a prompt. (The update key above is separate from such a certificate.)

## Day to day

```bash
cd /opt/gamehub/deploy
docker compose ps                         # status
docker compose logs -f api                # crawler and API log
git pull && docker compose up -d --build  # new server code
```

**Backup** of the database (daily via cron is a good idea):

```bash
docker compose exec -T db pg_dump -U gamehub gamehub | gzip > /root/gamehub-$(date +%F).sql.gz
```

The data can always be rebuilt from Steam within an hour, so losing it is annoying (crawled mod lists, statistics), not fatal.

## Without a VPS (test phase)

See [MITTWALD.md](MITTWALD.md): the service runs as one Node.js file on Mittwald hosting.

## Without Docker (development)

`npm run api` still works without a database: state then goes to JSON files in `apps/api/data`. Set `DATABASE_URL=postgres://...` to use Postgres locally; an existing JSON snapshot is taken over on the first start.
