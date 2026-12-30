# GameHub website

One long page with jump links: hero, features, numbers, "plays fair", games, FAQ, download.
Built with [Astro](https://astro.build) (plain HTML/CSS at the end, very little JavaScript).

## Start it locally

From the repository root:

```bash
npm run web
```

Then open http://localhost:4321. Changes to files in `src/` show up right away.

## Build for the server

```bash
cd website
npm install
npm run build      # writes the finished site to website/dist/
npm run preview    # optional: look at the built version on http://localhost:4321
```

`dist/` can be served by any web server. For the test phase on ollio.de/gamehub use
`npm run build:ollio` instead (see deploy/MITTWALD.md).

## Going live on www.gamehubdb.io

Push to `main`. The "Website" GitHub workflow (`.github/workflows/website.yml`) builds the site with
`npm run build:gamehubdb`, packs it with Caddy (`deploy/website-vps/Dockerfile`) and publishes
`ghcr.io/olliollio/gamehub-web`. The LauncherDB VPS checks for a new image every 5 minutes and switches
to it by itself, so the change is live within about 10 minutes. Nobody logs in to the server; see
`deploy/website-vps/docker-compose.yml` for how it runs there. To publish without a code change, run the
workflow by hand (Actions, Website, Run workflow).

## Statistics (/stats/)

Once a day at about 18:07 UTC the "Mod stats" workflow (`.github/workflows/mod-stats.yml`) reads the public
DayZ server list of LauncherDB, counts the mods (`scripts/mod-stats.mjs`), saves the result on the branch
`stats-data` and publishes the website again. In the same run `scripts/game-stats.mjs` counts players, servers,
maps and settings of all six games into `games/stats.json`, and adds the day to `games/history.json`. The
"Day by day" charts show once there are five days. That branch also keeps one file per day
(`dayz/days/<date>.json`), which the rising and falling mods are worked out from, so do not delete it.
If a run fails, the pages keep the numbers of the day before.

`npm run dev` and `npm run build` fetch the latest numbers by themselves (`scripts/get-stats.mjs`).

## Changelog (/changelog/)

Shows `apps/desktop/release-notes/<version>.md` for every version, newest first. A new version needs nothing
extra: `scripts/get-changelog.mjs` collects the notes at each build and leaves out versions the GameHub server
does not offer yet, so notes may be on `main` before the release. The page picks the version up with the next
build after the upload (the push with the new Safety values, or the daily "Mod stats" run at the latest).

## Where things are

| Path | What |
| --- | --- |
| `src/pages/index.astro` | The page: order of the sections |
| `src/components/OwnersPage.astro`, `JoinPage.astro` | `/server-owners/`: owners copy a "Join with GameHub" button; `/join/<game>/?server=<ip:port>`: the page behind it. These links are out in the wild, keep them working |
| `src/components/ClaimPage.astro`, `src/scripts/owner-api.ts` | `/my-servers/`: owners sign in with Steam and prove a server with a code in its name. The calls go to LauncherDB, which answers them only on www.gamehubdb.io, so signing in cannot be tried on localhost |
| `src/components/StatsOverviewPage.astro`, `GameStatsPage.astro` | `/stats/`: all games side by side; `/stats/<game>/`: one game in numbers. The groups of the boxes (team size, wipe cycle, …) are set in `scripts/game-stats.mjs`, their names in the page |
| `src/components/ModStatsPage.astro` | `/stats/dayz/mods/`: the most used mods on DayZ servers, see above |
| `src/components/ServersPage.astro` | `/servers/<game>/`: the live server list of a game with "Open in GameHub". What it shows and filters: `src/scripts/server-list.ts`, which follows the rules of the launcher; change both together |
| `src/components/ChangelogPage.astro` | `/changelog/`: all versions and their release notes, see above |
| `src/components/ServerCheck.astro` | Shows a DayZ server's outdated and removed mods. On the start page (`ModsTeaser.astro`) and the stats page |
| `src/site-pages.ts` | List of all pages. A page added here is built in every language and lands in the sitemap |
| `src/pages/sitemap.xml.ts`, `robots.txt.ts`, `llms.txt.ts` | For search engines and AI assistants, made from the page list and the English texts |
| `src/structured-data.ts` | Facts about GameHub and its pages for search engines (JSON-LD). No ratings while there are no real ones |
| `public/og/` | Preview pictures for shared links, 1200 x 630, one per page in `site-pages.ts`. A new page needs one |
| `src/components/` | One file per section (`Hero`, `Features`, `Faq`, …) with its own styles |
| `src/styles/tokens.css` | Colours, fonts, sizes. Same values as the launcher |
| `src/scripts/motion.ts` | Smooth scrolling ([Lenis](https://lenis.darkroom.engineering)) and all scroll animations ([GSAP ScrollTrigger](https://gsap.com/docs/v3/Plugins/ScrollTrigger/)) |
| `src/assets/shots/` | Launcher screenshots (December 2026 interface, demo data: no personal names or Steam IDs). Astro turns them into small WebP files |

## Motion and accessibility

- Visitors whose system is set to "reduce motion" get normal scrolling and no animations;
  everything is visible right away. Same without JavaScript.
- The sideways feature section only runs on screens 900 px and wider; phones get a plain list.
- Fonts (Inter, JetBrains Mono, Oxanium) are bundled with the site, so no requests to Google.

## Placeholders

- Numbers in the hero and the stats section are fixed values from late November 2026. They can later
  come live from the server API.
- The download button asks `/v1/app/latest` on the same domain (like the old page); until the server
  is online it says "Coming soon".
