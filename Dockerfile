# syntax=docker/dockerfile:1
# =============================================================================
# MailCollect v1 — single-container backend image (PROJECT_NOTES: Deployment
# Model, zero-config default). Ships: backend + CLI + shared types.
# The Nuxt UI in app/ builds as the SIBLING image Dockerfile.app
# (mailcollect-app) — this image serves API/WS/SMTP (+CLI via docker exec);
# docker-compose.yml wires the pair (app proxies /api/v1 to this backend).
#
# Quickstart contract:
#   docker run -v mc-data:/data -p 8080:8080 -p 1025:1025 mailcollect
#   -> HTTP+WS on 8080 (GET /healthz), SMTP catcher on 1025,
#      SQLite DB + .eml/attachment store under /data.
#      The named volume IS the database: recreate without it = data loss.
#
# NODE_ENV stays `development` in the image on purpose: production mode
# fail-fasts without JWT_SECRET (backend/src/core/config.ts), which would
# break the zero-config quickstart. Team/production deployments set
# NODE_ENV=production + JWT_SECRET explicitly (see docker-compose.yml).
#
# v1 runs TypeScript directly through tsx (no compile step). tsx is a runtime
# DEPENDENCY (not devDependency) precisely so the image install can be
# `--prod` — pentest PT-06: the dev toolchain (vitest/vite/tinypool) was
# riding into shipped images and showed up in CVE scans.
# =============================================================================

FROM --platform=$BUILDPLATFORM node:26-slim AS build
WORKDIR /app
# Node 26 no longer bundles corepack (unshipped upstream) -> install the
# pinned pnpm directly. No `packageManager` field in package.json (not
# editable in this wave), so we pin the version that produced the lockfile
# (host 12.15.0, lockfile v9.0).
RUN npm install -g pnpm@12.15.0

# Manifest layer first (dependency caching). ALL five workspace manifests are
# copied: pnpm --frozen-lockfile refuses a lockfile whose importer set no
# longer matches the workspace, and app/ + harness/ are importers. The install
# itself is then filtered to backend + cli (+ their workspace dep shared), so
# Nuxt and Playwright never enter the install graph, let alone the image.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY cli/package.json cli/
COPY app/package.json app/
COPY harness/package.json harness/
RUN pnpm install --frozen-lockfile --prod \
      --filter @mailcollect/backend... --filter @mailcollect/cli...

# Sources last (code changes don't invalidate the dependency layer above).
COPY shared ./shared
COPY cli ./cli
COPY backend ./backend

# ---------------------------------------------------------------------------
FROM node:26-slim
WORKDIR /app/backend
# curl-free image: HEALTHCHECK uses node's own fetch (PT-06 attack-surface trim).
# debugging via docker exec). node:26-slim's `node` user (uid 1000) runs the
# app — no root.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/*

# pnpm workspace layout copied verbatim: the root .pnpm store plus the
# per-package node_modules symlink trees (relative links, /app path stable).
COPY --from=build --chown=node:node /app/node_modules /app/node_modules
COPY --from=build --chown=node:node /app/backend/node_modules /app/backend/node_modules
COPY --from=build --chown=node:node /app/cli/node_modules /app/cli/node_modules
COPY --from=build --chown=node:node /app/shared/node_modules /app/shared/node_modules
COPY --from=build --chown=node:node /app/shared /app/shared
COPY --from=build --chown=node:node /app/backend /app/backend
COPY --from=build --chown=node:node /app/cli /app/cli

# The mailcollect CLI ships inside the container (PROJECT_NOTES: CLI Client —
# `docker exec <ctn> mailcollect ...`). Thin wrapper instead of the package
# bin's `#!/usr/bin/env -S npx tsx` shebang: no npx cold start, no PATH
# guessing; cwd=/app/cli makes the bare `tsx` in --import resolvable.
RUN printf '#!/bin/sh\ncd /app/cli && exec node --import tsx /app/cli/src/main.ts "$@"\n' \
      > /usr/local/bin/mailcollect && chmod +x /usr/local/bin/mailcollect

# Bind on all interfaces inside the container: the host-run quickstart defaults
# HTTP_HOST/SMTP_HOST to 127.0.0.1 (never accidentally exposed on the LAN);
# inside a container that would mean no ingress at all.
ENV NODE_ENV=development \
    DATA_DIR=/data \
    HTTP_HOST=0.0.0.0 \
    SMTP_HOST=0.0.0.0 \
    HTTP_PORT=8080 \
    SMTP_PORT=1025 \
    TZ=UTC

# SQLite DB + message/attachment store live here (PROJECT_NOTES: Storage
# Layout). Backup story = copy the volume (plus `VACUUM INTO` for a
# consistent SQLite snapshot).
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]
EXPOSE 8080 1025

# Runtime needs ONLY the node binary: npm (and its vulnerable bundled
# tar, 22 HIGH in trivy PT-06b) is stripped from the final stage — image
# tooling lives in build stages, containers run plain `node`.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# PID1 = node with its own signal handling: backend/src/index.ts installs
# SIGTERM/SIGINT handlers that drain HTTP -> SMTP -> job workers -> storage.
# No dumb-init: no child processes to reap, and tsx runs in-process via
# --import (one node process, signals land directly).
CMD ["node", "--import", "tsx", "/app/backend/src/index.ts"]
