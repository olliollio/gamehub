# The launcher's service on the VPS (app.gamehubdb.io)

A small service of its own (`apps/api/src/app.ts`, no database, no Steam key):

| Address | What it does |
| --- | --- |
| `/updates/win/latest.json`, `/updates/win/GameHub-Setup-<version>.exe` | App updates and installers |
| `/download/windows`, `/v1/app/latest` | The website's download button and its version line |
| `/s/<ip:port>`, `/s/<game>/<ip:port>` | Share links, for all six games. Name, map and players come from LauncherDB |
| `/v1/stats?key=<STATS_KEY>` | Private download counter |
| `/v1/games/rust/map` | Rust map pictures (only with `RUSTMAPS_API_KEY`) |
| `POST /v1/servers/mods` | Answers 200 and drops the lists. The app sends them to LauncherDB only after this answer, so it must stay |
| `/health` | Version on offer, last look for a new one, and what went wrong |

It has **no server list**. An app built for this address has no second list when LauncherDB does not answer.

## Releasing a version

Nobody uploads anything to the VPS. Every 3 minutes the service looks in two places and takes the newest version:

1. the newest **GitHub release** of this repository (`latest.json` and `GameHub-Setup-<version>.exe` attached to it),
2. Mittwald (`https://gamehub-api.ollio.de/updates/win`), as today.

So releasing on Mittwald keeps working as it does now. It checks the installer's signature with GameHub's update key and
that the signature belongs to that version; anything else is refused and shows in `/health`. It never goes back to an
older version: to withdraw a release, publish a higher one.

## Moving over

1. Merge this, make the package `gamehub-app` public on GitHub, start the Docker project, add the address in Cloudflare.
2. Check `https://app.gamehubdb.io/health` and a share link.
3. Build the next launcher version with `GAMEHUB_RELEASE_API_URL=https://app.gamehubdb.io` and
   `GAMEHUB_DOWNLOAD_URL=https://gamehub-api.ollio.de`, and put it on **Mittwald**: installed copies look there, install it
   from there, and from then on ask the new address. The second setting keeps the installer's address in Mittwald's
   `latest.json` on Mittwald, so the update works before the VPS has copied the file (about 3 minutes) or while it is down.
4. Point the website at the new address (`website/scripts/build-gamehubdb.mjs`, `get-changelog.mjs`).
5. A few weeks later, publish releases on GitHub only, then let Mittwald forward to the new address.
   Forward with **307**, not 301 or 302: those turn the app's `POST` into a `GET`. Share links already posted in Discord
   and copies of the app that were not opened for a long time still use the old address, so keep the forwarding.
6. Download counts so far stay on Mittwald. Save `https://gamehub-api.ollio.de/v1/stats?key=…&format=json` before switching it off.
