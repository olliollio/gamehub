# GameHub

DayZ server browser and mod launcher for Windows. Rebuild of the original GameHub Launcher with a local desktop UI, no Replit dependency and a small self-hosted backend.

## Layout

| Path | Purpose |
| --- | --- |
| `packages/games` | Game registry (DayZ, Rust, 7 Days to Die), shared server-list types, per-game tag parsers |
| `packages/dayz-core` | Steam, Workshop, A2S server query and DayZ logic in TypeScript (used by the server list service) |
| `apps/desktop` | The Windows app (Tauri): React interface in `src/renderer`, Rust backend in `src-tauri`. See `apps/desktop/README.md` |
| `apps/api` | Server list service: Steam Web API list of populated servers, A2S crawler for mod lists, gzip JSON API with ETag, release info for the download page |
| `website` | Public website (Astro, one page with smooth scrolling and scroll animations). See `website/README.md` |
| `deploy` | Docker setup for the VPS: api + Postgres + Caddy (HTTPS, update files, download page). See `deploy/README.md` |

## Development

Requires Node 22+ and npm; for the app also Rust (stable, MSVC) and the Visual Studio C++ Build Tools on Windows.

```bash
npm install
npm run typecheck
npm test
```

Run the server list service (needs `STEAM_API_KEY` in `apps/api/.env`, listens on http://127.0.0.1:8787):

```bash
npm run api
```

Run the app with hot reload (uses the local service unless `GAMEHUB_API_URL` is set). Interface changes reload with Ctrl+R; Rust changes rebuild and restart the app by themselves:

```bash
npm run dev
```

Set `GAMEHUB_DISABLE_STEAMWORKS=1` to keep Steam from showing you as "playing DayZ" while developing (mod downloads then fall back to opening Workshop pages).

Build a Windows installer (`apps/desktop/src-tauri/target/release/bundle/nsis`); signed release builds come from the "GameHub release" GitHub workflow, see `deploy/README.md`:

```bash
npm run dist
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
2. Put tag/name parsing for its server list in `packages/games/src/<game>.ts` (see `rust.ts`, `sevendays.ts`).
3. API: add a store for it in `apps/api/src/store.ts` (`BaseStore` subclass) and wire it in `apps/api/src/index.ts`. It is served at `/v1/games/<game>/servers`. `GAMES` picks the games (default `dayz,rust,7dtd`).
   Browse filters for Rust (wipe, cycle, team size, gather rate, mode, region) live in `packages/games/src/rust-filter.ts`.
4. App: add the game to the Rust backend (`apps/desktop/src-tauri/src/lib.rs`, list and query commands). Game-specific calls (`listServers`, `queryServer`, `refreshServer`, `joinServer`) take the game id as their optional last argument.

Rust (the game) has its own browse page (`RustBrowsePage.tsx`) and backend (`src-tauri/src/rust_game.rs`): the list comes from LauncherDB (`/v1/servers?game=rust`; the GameHub service's `/v1/games/rust/servers` is the fallback), details over A2S, joining through `steam://connect/<ip>:<port>`.

## License

GameHub is open source under the [MIT License](LICENSE). A few parts come from others and keep their own terms, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). In particular, Valve's `steam_api64.dll` is not open source and not covered by the MIT License.

GameHub is a community project and not affiliated with Valve or the makers of the supported games. Game names, and game and mod images in screenshots, belong to their owners.
