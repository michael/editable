# syntax = docker/dockerfile:1

# Pinned to an exact release; Dependabot proposes updates (.github/dependabot.yml).
FROM oven/bun:1.5.0-slim AS base

LABEL fly_launch_runtime="Bun"

WORKDIR /app

ENV NODE_ENV="production"

COPY --link bunfig.toml bun.lock package.json ./

# Install dependencies before copying application code so this layer stays
# reusable until package.json or bun.lock changes.
FROM base AS dependencies

RUN bun install --frozen-lockfile --production=false

# The runtime-only dependency tree. This stage deliberately does not depend on
# application source, so code-only changes cannot invalidate the final image's
# node_modules layer.
FROM base AS production-dependencies

RUN bun install --frozen-lockfile --production

# Build stage
FROM dependencies AS build

COPY --link . .

RUN mkdir /data && bun run build && bun run build:renderer && \
    mv /app/node_modules /build-dependencies

# Final stage
FROM base

RUN apt-get update -qq && \
    apt-get install --no-install-recommends -y sqlite3 procps curl nano less ca-certificates && \
    rm -rf /var/lib/apt/lists /var/cache/apt/archives

# Litestream for continuous database replication (see README → Automated backups).
# Pinned by digest; Dependabot proposes updates to version and digest together.
COPY --link --from=litestream/litestream:0.5.21@sha256:6b1f965e3f8d6bc6b8b6664f956526b340e10b5f7ae04dc2b51c9cbce097d1a1 /usr/local/bin/litestream /usr/local/bin/litestream

# Keep the large dependency tree separate from the frequently changing
# application so registries and Docker's local image store can share it across
# code-only releases. The build stage moved its development dependencies out
# of /app, making the broad application copy below safe and omission-proof.
COPY --link --from=production-dependencies /app/node_modules /app/node_modules
COPY --link --from=build /app /app

# Copy .sqliterc for convenient sqlite3 CLI usage
COPY --link --from=build /app/.sqliterc /root/.sqliterc

RUN mkdir -p /data
VOLUME /data

EXPOSE 3000

CMD ["bun", "/app/scripts/start-app.js"]
