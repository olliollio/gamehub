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

## Release builds of the app

Build the installer on Windows with the server address baked in. Installed builds use it for the server list and for updates:

```powershell
$env:GAMEHUB_RELEASE_API_URL = "https://<domain>"
npm run dist
```

## Shipping an update

1. Raise `version` in `apps/desktop/package.json` (e.g. `0.1.0` → `0.2.0`), then build as above.
2. Upload from `apps/desktop/release` to `/opt/gamehub/deploy/updates/win/` on the server, **installer and blockmap first, `latest.yml` last** (the app reads `latest.yml` and then downloads the installer it names):
   ```powershell
   scp apps/desktop/release/GameHub-Setup-0.2.0.exe apps/desktop/release/GameHub-Setup-0.2.0.exe.blockmap root@<server>:/opt/gamehub/deploy/updates/win/
   scp apps/desktop/release/latest.yml root@<server>:/opt/gamehub/deploy/updates/win/
   ```
3. Running copies of GameHub find it within a few hours (or at the next start), download it in the background and install it when closed. The download page links the new version right away.

Keep the previous installer in the folder for a few days; people who downloaded `latest.yml` a moment earlier may still ask for it.

Installers are not code-signed yet. Windows SmartScreen will warn on the first install; updates install without a prompt. Once a certificate exists, add `publisherName` under `win:` in `apps/desktop/electron-builder.yml` and updates are then checked against that signature as well.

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

## Without Docker (development)

`npm run api` still works without a database: state then goes to JSON files in `apps/api/data`. Set `DATABASE_URL=postgres://...` to use Postgres locally; an existing JSON snapshot is taken over on the first start.
