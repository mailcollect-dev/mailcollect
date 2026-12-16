# pkg wave — packaging & CI decisions (2026-12-16)

Artifacts owned by this wave: `Dockerfile`, `.dockerignore`, `docker-compose.yml`,
`.github/workflows/ci.yml`, this note. No other files touched (root
`package.json` has no `packageManager` field — uneditable here, so pnpm is
pinned in both the Dockerfile and CI instead).

## Image
- **What ships**: `shared` + `backend` + `cli` only. The Nuxt `app/` is NOT in
  the v1 backend image — UI ships separately later (comment in Dockerfile).
- **Multi-stage**: builder does a *filtered* install
  (`pnpm install --frozen-lockfile --filter @mailcollect/backend... --filter @mailcollect/cli...`)
  after copying **all five** workspace manifests — pnpm frozen-lockfile refuses
  a lockfile whose importer set shrank, but Nuxt/Playwright never enter the
  install graph this way.
- **Runtime = tsx, no compile step** (v1 tradeoff, documented in Dockerfile):
  `node --import tsx /app/backend/src/index.ts`. tsx is a devDependency of
  backend/cli, so the install is not `--prod` and some dev tooling (vitest)
  rides along. Revisit with a prebundle wave.
  Note: `--import tsx` (bare specifier) requires cwd where tsx resolves —
  WORKDIR is `/app/backend` and the CLI wrapper `cd /app/cli` first.
- **PID1 = node** with its own SIGTERM/SIGINT drain (`backend/src/index.ts`
  handlers: HTTP → SMTP → jobs → storage). No dumb-init: single process, no
  children to reap.
- **No native compile pain**: SQLite driver is built-in `node:sqlite`
  (STATUS.json), argon2 is `@node-rs/argon2` prebuilt, pg/smtp-server are pure
  JS. `node:26-slim` (glibc) matches host-tested prebuilds; musl left untested.
- **Env baked in**: `DATA_DIR=/data`, `HTTP_HOST=0.0.0.0`, `SMTP_HOST=0.0.0.0`
  (host defaults are 127.0.0.1 for LAN safety; a container needs ingress),
  ports 8080/1025, `TZ=UTC`.
- **`NODE_ENV` deliberately `development`** in the image: config fail-fasts on
  missing `JWT_SECRET` when production, which would break the zero-config
  `docker run` story (PROJECT_NOTES). Team deploys set
  `NODE_ENV=production + JWT_SECRET` via compose (commented example there).
- **Non-root**: node:26-slim's `node` user (uid 1000); `/data` pre-chowned so
  the named volume inherits writability on first use.
- **HEALTHCHECK** via curl (only reason curl is installed): `GET /healthz`
  (served at root and `/api/v1/healthz`, 200 only when storage health ok).
- **CLI in-container**: `/usr/local/bin/mailcollect` wrapper
  (`node --import tsx /app/cli/src/main.ts`) — faster and more robust than the
  package bin's `#!/usr/bin/env -S npx tsx` shebang.

## Compose
- **Deviation from the brief**: brief said ports `1025:25`; the container
  listens on `SMTP_PORT=1025` (nothing on 25), so the mapping is `1025:1025`
  (comment in file explains how to move it to host-25).
- `mc-data` named volume → `/data` (the whole backup unit; prominent warning).
- `analysis` profile: `rspamd/rspamd` (:11332) + `chromedp/headless-shell`
  (:9222 CDP, `shm_size: 1gb`) as **placeholders** — network contracts
  (`http://rspamd:11332`, `http://chromium-renderer:9222`) pinned now, backend
  wiring lands in the parity-analysis wave; features degrade when absent
  (ARCHITECTURE §6). Default `docker compose up` = core only.
- SMTP STARTTLS example: commented `SMTP_TLS_CERT/SMTP_TLS_KEY` envs (already
  implemented in `backend/src/smtp/server.ts`) + commented
  `./certs:/etc/mailcollect/tls:ro` mount.
- Single-replica boundary stated in the file header (in-process pub/sub).

## CI (`.github/workflows/ci.yml`)
- job `test`: pnpm 12.15.0 pinned via `pnpm/action-setup` (no packageManager
  field to inherit), Node 26 via setup-node + pnpm cache;
  `pnpm install --frozen-lockfile` → `pnpm -r typecheck` → `pnpm -r test`
  with a `postgres:17` service container and `MC_TEST_PG_URL` set
  (`pg.store.test.ts` self-skips without it — the service is what makes the PG
  suite real). `pnpm -r test` also runs harness `run-all --mode mock`
  (no Playwright browsers needed in mock mode).
- job `docker`: `docker compose config -q`, `docker build`, run with named
  volume `-p 18080:8080 -p 11025:1025`, healthz wait loop, then a real SMTP
  ingest → anonymous `GET /api/v1/messages` assertion (zero-config bootstrap
  seeds allow-all → anonymous, so no token needed in the smoke).

## Verified on host (Docker 29.9.1, Linux engine) — 2026-12-16, all PASS
- `node docs/reports/pkg/parse-check.mjs .github/workflows/ci.yml docker-compose.yml` → OK / OK
- `docker compose -f docker-compose.yml config -q` → clean
- `docker build -t mc-test .` → **success, image 554 MB** (~4 min cold, layers
  cached on rebuild). Two build bugs found + fixed by real runs:
  1. `corepack enable` exit 127 — Node 26 no longer bundles corepack →
     Dockerfile installs `pnpm@12.15.0` via npm directly (CI unaffected:
     pnpm/action-setup ships its own binary).
  2. `ERR_PNPM_NO_LOCKFILE` — pnpm-lock.yaml was missing from the manifest
     COPY layer → added.
- `docker run -d -v mc-smoke:/data -p 18080:8080 -p 11025:1025 mc-test`:
  - `GET :18080/healthz` → `{"ok":true,"checks":{"db":"ok"}}`; Docker
    reports container `health=healthy` (HEALTHCHECK wiring proven live)
  - `docs/reports/pkg/smtp-smoke.mjs` (same state machine as the CI job's
    inline script): SMTP msg accepted on :11025 and visible via anonymous
    `GET /api/v1/messages` — full ingest→API path proven
  - container user `node` (uid 1000); `/data` holds `mailcollect.db(+wal/shm)`
    + `raw/` store → DATA_DIR + named volume contract proven
  - `docker exec … mailcollect --version` → 0.1.0 (CLI ships in-image)
- Container + volume cleaned up after the run.
