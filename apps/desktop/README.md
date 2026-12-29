# GameHub app (Windows)

Tauri app: the React interface lives in `src/renderer`, the backend in Rust in `src-tauri`.
`src/bridge.ts` provides `window.gamehub` with the interface of `src/shared/ipc.ts`; every
method calls a Rust command in `src-tauri/src/lib.rs`.

- Run: `npm run api` in one terminal, `npm run dev` in another (from the repository root; needs
  Rust and the Visual Studio C++ Build Tools). Interface changes: Ctrl+R. Rust changes rebuild
  and restart the app by themselves.
- Data: `%APPDATA%\app.gamehub.launcher`. On the first start, settings, favourites, notes and mod
  history are copied from the newest earlier build (the old Electron app or the "GameHub Tauri
  Test" trial) when this app has none yet.
- Log file: `%LOCALAPPDATA%\app.gamehub.launcher\logs`.
- Release builds and updates: `npm run dist:release` or the "GameHub release" workflow, see
  deploy/README.md. Installed builds only accept updates signed with the update key whose public
  half is in `plugins.updater.pubkey` (tauri.conf.json); the key itself is a GitHub secret and
  backed up by Olli, never in the repo.
- Version for Nexus Mods (no self-updating allowed there): `npm run dist:nexus` with
  `GAMEHUB_RELEASE_API_URL` set, needs no signing key. Builds without the `self-update` feature, so
  the updater is not in the program; result in `release-nexus/`. Optional at build time:
  `GAMEHUB_NEXUS_PAGE_URL` (button to our page there) and `GAMEHUB_NEXUS_NOTICE=on` (notice about a
  newer version, needs `nexus.json` next to `latest.json` on the server), see
  `src-tauri/src/updates_nexus.rs`. Same folder and data as the normal version: each replaces the other.
- Developing: the browser's right-click menu (Inspect) works everywhere except on server and mod
  rows, where Shift + right-click opens it; F12 opens the developer tools.

Debug builds only: `GAMEHUB_DOCUMENTS_DIR` replaces the Documents folder (profiles) for tests,
`GAMEHUB_DISABLE_STEAMWORKS=1` keeps Steam from showing you as playing DayZ.
