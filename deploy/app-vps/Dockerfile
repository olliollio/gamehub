# The launcher's small service (apps/api/src/app.ts) as one file on plain Node.js.
# Built and published by .github/workflows/app-server.yml as ghcr.io/olliollio/gamehub-app.
# Build context is the repository root:
#   docker build -f deploy/app-vps/Dockerfile -t gamehub-app .

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/dayz-core/package.json packages/dayz-core/
COPY packages/games/package.json packages/games/
COPY apps/api/package.json apps/api/
COPY apps/desktop/package.json apps/desktop/
# esbuild comes with its own binary package, so install scripts are not needed.
RUN npm ci --ignore-scripts -w @gamehub/dayz-core -w @gamehub/games -w @gamehub/api
COPY packages packages
COPY apps/api apps/api
RUN npm run build -w @gamehub/dayz-core && npm run build -w @gamehub/games && npm run bundle -w @gamehub/api -- app

FROM node:22-alpine
RUN mkdir /data && chown node:node /data
COPY --from=build /app/apps/api/bundle/gamehub-app.mjs /app/gamehub-app.mjs
USER node
WORKDIR /app
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=192 HOST=0.0.0.0 PORT=8787 DATA_DIR=/data
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8787/health >/dev/null || exit 1
CMD ["node", "gamehub-app.mjs"]
