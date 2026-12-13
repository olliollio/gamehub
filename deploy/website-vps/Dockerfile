# syntax=docker/dockerfile:1
# The GameHub website as one image: Astro builds the static site, Caddy serves it.
# Built and published by .github/workflows/website.yml as ghcr.io/olliollio/gamehub-web.
#
# Build context is this folder (Caddyfile); the website source comes in as a second context:
#   docker build --build-context site=../../website -t gamehub-web .

FROM node:22-alpine AS build
WORKDIR /site
COPY --from=site package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
# Only what the build needs, so a local node_modules/ or dist/ never gets in.
COPY --from=site astro.config.mjs tsconfig.json ./
COPY --from=site scripts ./scripts
COPY --from=site public ./public
COPY --from=site src ./src
RUN npm run build:gamehubdb

FROM caddy:2.10-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /site/dist /srv
