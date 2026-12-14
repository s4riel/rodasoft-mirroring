# Worker image for Railway (Railway cannot pick a target of the multi-stage infra/docker/Dockerfile).
# Point the worker service at it with the variable RAILWAY_DOCKERFILE_PATH=infra/docker/worker.Dockerfile.
#   docker build -f infra/docker/worker.Dockerfile -t rodasoft-worker .
# It ships pg_dump for the backups (HU-CFG-07): Railpack images have none.

ARG NODE_VERSION=22.12.0
# Major version of pg_dump: the same as the database server or newer (Railway Postgres is on 18).
ARG PG_CLIENT_VERSION=18

FROM node:${NODE_VERSION}-bookworm-slim AS builder
ENV CI=true NX_DAEMON=false
RUN npm install -g pnpm@10.18.0 && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY package.json pnpm-lock.yaml ./
COPY apps/api/prisma ./apps/api/prisma
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm db:generate && pnpm nx build worker

FROM node:${NODE_VERSION}-bookworm-slim AS worker
ARG PG_CLIENT_VERSION
# pg_dump from the PGDG repository, because Debian bookworm ships 15.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates curl \
    && install -d /usr/share/postgresql-common/pgdg \
    && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
    && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update && apt-get install -y --no-install-recommends postgresql-client-${PG_CLIENT_VERSION} \
    && rm -rf /var/lib/apt/lists/* \
    && pg_dump --version
ENV NODE_ENV=production TZ=America/La_Paz
# Same layout as the repository, so a start command written for Railpack (`node dist/apps/worker/main.js`) still works.
WORKDIR /app
COPY --from=builder /repo/package.json ./package.json
COPY --from=builder /repo/node_modules ./node_modules
COPY --from=builder /repo/dist/apps/worker ./dist/apps/worker
USER node
CMD ["node", "dist/apps/worker/main.js"]
