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

## Where things are

| Path | What |
| --- | --- |
| `src/pages/index.astro` | The page: order of the sections |
| `src/components/OwnersPage.astro`, `JoinPage.astro` | `/server-owners/`: owners copy a "Join with GameHub" button; `/join/<game>/?server=<ip:port>`: the page behind it. These links are out in the wild, keep them working |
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
