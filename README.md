# GameHub

DayZ server browser and mod launcher for Windows. Rebuild of the original GameHub Launcher with a local desktop UI, no Replit dependency and a small self-hosted backend.

## Layout

| Path | Purpose |
| --- | --- |
| `packages/dayz-core` | Steam, Workshop, A2S server query and DayZ launch logic (Node, no Electron dependency) |
| `apps/desktop` | Electron app (planned) |
| `apps/api` | Server list and mod cache service (planned) |

## Development

Requires Node 22+ and npm.

```bash
npm install
npm run typecheck
npm test
```

Manual checks against real data:

```bash
# Query a live DayZ server: name, players, decoded mod list
npm run query -w @gamehub/dayz-core -- 1.2.3.4:2302

# Inspect the local Steam install: libraries, DayZ build, installed mods, Workshop updates
npx tsx packages/dayz-core/scripts/local-check.ts
```
