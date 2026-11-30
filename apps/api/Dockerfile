# GameHub server list service. Build from the repository root:
#   docker build -f apps/api/Dockerfile -t gamehub-api .
# deploy/docker-compose.yml does this for you.

FROM node:22-alpine AS build
WORKDIR /app
# The Electron app is not needed here; never download its binary.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/dayz-core/package.json packages/dayz-core/
COPY packages/games/package.json packages/games/
COPY apps/api/package.json apps/api/
COPY apps/desktop/package.json apps/desktop/
RUN npm ci --ignore-scripts -w @gamehub/dayz-core -w @gamehub/games -w @gamehub/api
COPY packages/dayz-core packages/dayz-core
COPY packages/games packages/games
COPY apps/api apps/api
RUN npm run build -w @gamehub/dayz-core && npm run build -w @gamehub/games && npm run build -w @gamehub/api

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY package.json package-lock.json ./
COPY packages/dayz-core/package.json packages/dayz-core/
COPY packages/games/package.json packages/games/
COPY apps/api/package.json apps/api/
COPY apps/desktop/package.json apps/desktop/
RUN npm ci --omit=dev --ignore-scripts -w @gamehub/api && npm cache clean --force
COPY --from=build /app/packages/dayz-core/dist packages/dayz-core/dist
COPY --from=build /app/packages/games/dist packages/games/dist
COPY --from=build /app/apps/api/dist apps/api/dist
# Runs as the unprivileged "node" user; DATA_DIR is only used without a database.
RUN mkdir -p /app/apps/api/data && chown node:node /app/apps/api/data
USER node
WORKDIR /app/apps/api
ENV HOST=0.0.0.0 PORT=8787
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD wget -qO- http://127.0.0.1:8787/health >/dev/null || exit 1
CMD ["node", "dist/index.js"]
