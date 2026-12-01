# GameHub on Tauri (trial)

The same interface as `apps/desktop` (it is built straight from `apps/desktop/src/renderer`),
with the backend in Rust instead of Electron's main process. `src/bridge.ts` provides
`window.gamehub` with the exact interface of `apps/desktop/src/shared/ipc.ts`.

Ported: settings, finding Steam/DayZ, the DayZ server list, background pings (A2S + ping.exe),
server details, favourites, notes, Steam Workshop (download queue, Mods page, unsubscribe, file
check), joining and starting DayZ, closing DayZ, profiles, servers on this PC and the home
network, the setup check and the DZSA import. Still open: app updates (step 5). Rust (the game)
is not in the Tauri build yet.

Debug builds only: `GAMEHUB_DOCUMENTS_DIR` replaces the Documents folder (profiles) for tests.

- Run: `npm run api` in one terminal, `npm run tauri:dev` in another (needs Rust and the
  Visual Studio C++ Build Tools).
- Installer: built by the "Tauri trial" GitHub workflow on every push to the `tauri` branch,
  next to the Electron installer for comparison.
- Memory: `scripts/measure.ps1` (see the comment at the top).

Settings live in their own folder (`%APPDATA%\app.gamehub.launcher.tauri-trial`), so the trial
never touches the Electron app's settings.
