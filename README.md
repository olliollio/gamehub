# GameHub

DayZ server browser and mod launcher for Windows. Rebuild of the original GameHub Launcher with a local desktop UI, no Replit dependency and a small self-hosted backend.

## Layout

| Path | Purpose |
| --- | --- |
| `packages/games` | Game registry (DayZ, Rust prepared), shared server-list types, per-game tag parsers |
| `packages/dayz-core` | Steam, Workshop, A2S server query and DayZ launch logic (Node, no Electron dependency) |
| `apps/desktop` | Electron app: local React UI, sandboxed renderer, validated IPC |
| `apps/api` | Server list service: Steam Web API list of populated servers, A2S crawler for mod lists, gzip JSON API with ETag, release info for the download page |
| `website` | Public website (Astro, one page with smooth scrolling and scroll animations). See `website/README.md` |
| `deploy` | Docker setup for the VPS: api + Postgres + Caddy (HTTPS, update files, download page). See `deploy/README.md` |

## Development

Requires Node 22+ and npm.

```bash
npm install
npm run typecheck
npm test
```

Run the server list service (needs `STEAM_API_KEY` in `apps/api/.env`, listens on http://127.0.0.1:8787):

```bash
npm run api
```

Run the desktop app with hot reload (uses the local service unless `GAMEHUB_API_URL` is set):

```bash
npm run dev
```

Set `GAMEHUB_DISABLE_STEAMWORKS=1` to keep Steam from showing you as "playing DayZ" while developing (mod downloads then fall back to opening Workshop pages).

Build a Windows installer into `apps/desktop/release`:

```bash
npm run dist
```

Automated smoke test of the built app (screenshots land in `apps/desktop/smoke-out`):

```bash
npm run build && npm run smoke -w @gamehub/desktop -- 1.2.3.4:2302
```

Manual checks against real data:

```bash
# Query a live DayZ server: name, players, decoded mod list
npm run query -w @gamehub/dayz-core -- 1.2.3.4:2302

# Inspect the local Steam install: libraries, DayZ build, installed mods, Workshop updates
npx tsx packages/dayz-core/scripts/local-check.ts
```

## Adding a game

GameHub is built around one adapter per game.

1. Register the game in `packages/games/src/registry.ts` (Steam app id, whether the client needs mods).
2. Put tag/name parsing for its server list in `packages/games/src/<game>.ts` (see `rust.ts`).
3. API: add a store for it in `apps/api/src/store.ts` (`BaseStore` subclass) and wire it in `apps/api/src/index.ts`. It is served at `/v1/games/<game>/servers`. Rust is prepared and enabled with `GAMES=dayz,rust`.
   Browse filters for Rust (wipe, cycle, team size, gather rate, mode, region) live in `packages/games/src/rust-filter.ts`.
4. Desktop: implement `GameAdapter` (`apps/desktop/src/main/games/types.ts`) next to `dayz.ts` and add it to `createAdapters()`. Game-specific IPC calls (`listServers`, `queryServer`, `refreshServer`, `joinServer`) take the game id as their optional last argument and are routed to the adapter.

Rust has its adapter (`games/rust.ts`, join via `steam://connect`) and its own browse page (`RustBrowsePage.tsx`). It is off in release builds; try it in development with `GAMES=dayz,rust` for `npm run api` and `GAMEHUB_GAMES=dayz,rust` for `npm run dev`. A game switch then appears in the sidebar.
