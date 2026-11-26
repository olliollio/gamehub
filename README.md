# GameHub

DayZ server browser and mod launcher for Windows. Rebuild of the original GameHub Launcher with a local desktop UI, no Replit dependency and a small self-hosted backend.

## Layout

| Path | Purpose |
| --- | --- |
| `packages/dayz-core` | Steam, Workshop, A2S server query and DayZ launch logic (Node, no Electron dependency) |
| `apps/desktop` | Electron app: local React UI, sandboxed renderer, validated IPC |
| `apps/api` | Server list and mod cache service (planned) |

## Development

Requires Node 22+ and npm.

```bash
npm install
npm run typecheck
npm test
```

Run the desktop app with hot reload:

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
