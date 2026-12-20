# syntax=docker/dockerfile:1
# =============================================================================
# MailCollect v1 — Nuxt UI container (companion to the backend image).
# Ships ONLY the built Nitro output (app/.output) — no sources, no node_modules
# beyond what the bundle itself needs (.output/server/node_modules is
# self-contained). Two deployment modes, same image:
#
#   real-backend mode (the v1 default pairing, see docker-compose.yml):
#     docker run -e MC_BACKEND_URL=http://mailcollect:8080 -p 3000:3000 \
#       mailcollect-app
#     -> every /api/v1 call passes through to the backend (cookie auth,
#        XFF append); realtime degrades to honest polling (docs:
#        docs/reports/app-backend/NOTES.md).
#
#   standalone demo mode (no MC_BACKEND_URL): the in-container Nuxt mock
#     serves the API in-memory — demo/eval only, data is not persisted.
#
# Health: GET /healthz is answered by the app itself in mock mode and proxied
# to the backend's /healthz in real-backend mode — always a meaningful signal.
# =============================================================================

FROM --platform=$BUILDPLATFORM node:26-slim AS build
WORKDIR /app
RUN npm install -g pnpm@12.15.0

# Manifest layer first (dependency caching); all workspace manifests because
# pnpm --frozen-lockfile matches the whole importer set, then filter to app.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY cli/package.json cli/
COPY app/package.json app/
COPY harness/package.json harness/
RUN pnpm install --frozen-lockfile --filter @mailcollect/app...

# Sources + build. Nuxt bakes NUXT_* runtime config at build time but the
# runtime also reads NUXT_* / PORT / HOST env overrides — we keep everything
# env-driven (MC_BACKEND_URL is checked per-request, not at build).
COPY shared ./shared
COPY app ./app
RUN pnpm --filter @mailcollect/app exec nuxt build

# ---------------------------------------------------------------------------
FROM node:26-slim
LABEL org.opencontainers.image.licenses="MIT"
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/*

COPY --from=build --chown=node:node /app/app/.output /app/.output

# Legal layer (see the backend Dockerfile): the Nitro bundle carries no per-package
# LICENSE files — the bundler inlined the code — so the MIT grant and the generated
# third-party notices travel as files instead.
COPY --chown=node:node LICENSE THIRD-PARTY-NOTICES.md /app/

ENV HOST=0.0.0.0 \
    PORT=3000 \
    TZ=UTC

EXPOSE 3000
USER node

# node:26-slim has no curl — use node's own fetch for the healthcheck.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", ".output/server/index.mjs"]
