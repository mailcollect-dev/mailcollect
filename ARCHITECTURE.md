# MailCollect — ARCHITECTURE.md

Source of truth for domain requirements: `PROJECT_NOTES.md` (decisions locked 2026-12-14).
This document defines subsystem layout, shared domain model, public contracts, conventions,
budgets, and the dependency policy. Where this refines the notes, the refinement is
**stated as an assumption** below. `docs/STATUS.json` tracks build/critic state.

## 1. Repository layout (pnpm workspaces)

```
/backend        Fastify HTTP API + SMTP ingestion + WS push + ingest pipeline + jobs
  src/core      domain model, rules/filters engine, config, internal event bus  (integrator-owned)
  src/storage   Drizzle schema, migrations (SQLite+PG), SearchProvider seam, file store
  src/api       routes, auth (sessions/tokens), ACL decorators, error envelope
  src/smtp      smtp-server listener, mailparser pipeline
  src/realtime  WebSocket hub fed by the event bus
  src/jobs      webhook delivery+retry, retention purge, link check, async analysis
  src/mcp       MCP endpoint (opt-in /api/v1/mcp): tool registry + injected API client
/app            Nuxt 4 webmail + admin UI (Nuxt UI / Tailwind)
/cli            `mailcollect` CLI (talks the REST API — never the DB directly)
/shared         zod schemas + inferred TS types: the single contract source
/harness        verification: Playwright web checks, API contract suite, CLI suite, fixtures
/docs           STATUS.json now; VitePress site later
/docker         Dockerfile, docker-compose.yml (profiles: rspamd, chromium-renderer)
```

Rule: one package per folder; a builder owns exactly one folder. Cross-cutting changes to
`shared`, `backend/src/core`, or contracts go through the **integrator** only.

## 2. Shared domain model (canonical in `shared/`, zod-defined)

- `User { id, email, name, role: admin|user, enabled, createdAt }`
- `Group { id, name, memberIds }`
- `Message { id, receivedAt, from, to[], cc[], bcc[], subject, messageId, inReplyTo,
  references[], hasAttachments, size, rawPath, snippet }` — raw MIME + attachments on
  filesystem (content-addressed under `data/`), DB stores metadata + pointers.
- `MessageState (per-user) { read, deleted, folderIds[], starred }` — junctions; folders
  multi-assign (labels); system folders `Inbox`, `Starred`, `Archive`.
- `Rule { id, kind: allow|deny, targets: anonymous|userId|groupId, groups: ConditionGroup }`
- `ConditionGroup { logic: ALL|ANY, conditions: [{ field: from|to|cc|bcc|subject|body|
  header(name), op: contains|not_contains|equals|starts_with|ends_with|matches_regex,
  value }] }` — same shape for visibility rules and per-user filters.
- `Filter { id, userId, order, stop?, match: ConditionGroup, actions: [markRead|moveTo|
  delete|star] }`
- `Webhook { id, url, secret?, boundTarget, attempts, status }` + `WebhookDelivery` log
- `ApiToken { id, userId?, label, scopes: user|admin, expiresAt?, prefix, hash }`
- `Session { refreshChain: userId, tokenVersion }` — short-TTL JWT + revocable DB refresh.
- Timestamps: **UTC ISO-8601** everywhere (API, fixtures, DB).
- Default rule set on bootstrap: seeded `allow all → anonymous` rule (see notes).

## 3. Public contracts

### REST API — prefix `/api/v1` (Fastify, zod schemas from `shared/`)
- `GET /healthz` (unauth), `GET /metrics` (optional, Prometheus text)
- Auth: `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`; cookie session
  (access JWT 10 min + DB refresh token); Bearer `mc_<random>` API tokens (argon2-hashed).
- `GET /messages?query&folder&read&starred&from&to&subject&before&after&limit&cursor`
- `GET /messages/:id` · `GET /messages/:id/raw` · `GET /messages/:id/attachments/:attId`
- `DELETE /messages/:id` (soft-delete for caller) · `PATCH /messages/:id/state`
  (read/star/folders) · `POST /messages/:id/release` (forward/replay; admin or grant)
- `GET|POST|PATCH|DELETE /folders` · `GET /threads` (server-assisted grouping)
- `GET|POST /filters` (per-user) · `POST /filters/run` (retroactive)
- `GET /search?q=...` (FTS, visibility-scoped)
- Admin (`/api/v1/admin/...`): `users`, `groups`, `rules`, `webhooks`,
  `webhooks/:id/deliveries`, `settings`, `audit-log`
- `ALL /api/v1/mcp` — MCP endpoint (opt-in, `MCP_ENABLED=1`): Streamable HTTP, stateless per-request
  server (SDK v2); 10 read + 4 write tools (`MCP_ALLOW_WRITE=1`) calling the routes above in-process
  via `app.inject()`; documented in `docs/MCP.md`
- `GET /ws` — WebSocket push: `message_ingested`, `state_changed`, `rule_changed`
- Error envelope: `{ error: { code, message, details? } }`; codes SCREAMING_SNAKE
  (`AUTH_REQUIRED`, `AUTH_TOKEN_EXPIRED`, `NOT_FOUND`, `VALIDATION`, `RULE_DENY`,
  `RATE_LIMITED`, `INTERNAL`). HTTP mapping fixed in `shared/`.

### CLI — `mailcollect` (commander), REST client, `MAILCOLLECT_URL`/`MAILCOLLECT_TOKEN`
- `messages` `read <id>` `wait [--from --to --subject --timeout --json]`
- `folders` `move <id> <folder>` `delete <id>` `export <id> -o file.eml` `watch`
- **backlog-first `wait`** (notes: spec-locked), `--json` on all read commands
- Exit codes: `0` ok · `1` runtime/API error · `2` usage error · `3` wait timeout/no-match
- `--version`, `--help` everywhere; human output when TTY, explicit with `--json`

### Internal events (backend in-process bus, typed in `core/`)
`message_ingested`, `filters_applied`, `visibility_recomputed`, `webhook_due`,
`state_changed`, `rule_changed` — subscribers are fault-isolated (see §6).

## 4. Conventions

- TypeScript strict everywhere; no `any` at module boundaries; zod validates every input.
- Deterministic fixtures: seeded RNG (`SEED=42`), fixed clock in tests (`2026-01-01T00:00:00Z`),
  fixture builder in `harness/fixtures/` seeds: default rules, admin, 2 users, 1 group,
  40 messages (html/text/multipart/attachment/threaded/dup-messageid edge cases).
- DB: dual-dialect from day one; every migration + query tested on SQLite **and** PG in CI.
- Search behind one `SearchProvider` seam (FTS5 / tsvector+GIN; engine DDL in migrations only).
- SQLite via **node:sqlite or better-sqlite3, WAL + busy_timeout at startup** (assumption:
  whichever has a working prebuild on Node 26 — checked at scaffold time, logged in STATUS.json).

## 5. Reliability & performance budgets

- API list/search p95 < 150 ms with 10k stored messages (fixture run).
- SMTP `DATA` acceptance overhead p99 < 200 ms excluding client upload time.
- WS push visible client-side < 500 ms after ingest.
- CLI cold start < 300 ms; `wait` poll/WS latency < 300 ms.
- Zero uncaught exceptions; zero browser console errors / `pageerror`s / failed
  requests on every harness route (checked by Playwright).
- Every module runnable: `pnpm -r typecheck && pnpm -r test` must stay green between waves.

## 6. Failure isolation

- Ingest pipeline never awaits analysis side effects: link check, spam, HTML-compat,
  webhooks run in `jobs/` queue; a crashing job cannot reject ingestion.
- Optional sidecars (rspamd, chromium renderer) are probed once + lazily; UI degrades
  (greyed panels) — absence never errors a route.
- WS hub, webhook delivery, purge job each wrapped in supervisor: logged, restarted,
  never propagate to Fastify or SMTP listeners.

## 7. Dependency policy (approved list; permissive licenses only)

fastify + @fastify/{jwt,websocket,cors,rate-limit,cookie} · smtp-server · mailparser ·
drizzle-orm + drizzle-kit · better-sqlite3 **or** node:sqlite (see §4) · pg ·
@node-rs/argon2 (prebuilt, no node-gyp) · zod · commander · pino · prom-client ·
nuxt + @nuxt/ui · playwright (harness only) · vitest + tsx (dev).
Anything else needs an integrator-approved entry here first.

## 8. Verification harness (built before features — wave 1)

- `harness/web`: Playwright — loads `/inbox`, `/messages/:id`, `/settings`, `/admin/*`
  at 2 viewports (1440, 390); PNGs + JSON log (console/pageerror/network 4xx-5xx/overflow).
- `harness/api`: vitest contract suite against a live backend on ephemeral port with
  fixture seed — happy paths, validation errors, auth matrix (anonymous/user/admin/token),
  healthz/metrics.
- `harness/cli`: spawns the CLI against the live instance; asserts exit codes, `--json`,
  backlog-first `wait` (including the race case: message arrives *before* wait starts).
- `harness/run-all.mjs` orchestrates: boot → wait ready → web+api+cli → JSON report to
  `docs/reports/`.
- Nothing is claimed without a run artifact (report path + screenshot).

## 9. Assumptions & deviations (running list)

1. Monorepo layout refined: `packages`-style top level (`/shared`, `/cli`, `/harness`)
   added around the notes' `backend/app/docs` — same intent, cleaner contract sharing.
2. Argon2 via `@node-rs/argon2` (prebuilt binaries) instead of native `argon2` — notes
   only mandate argon2id.
3. `Archive`/`Starred` system folders are rows with `system=true`, not magic strings.
4. `GET /threads` exists so threading is client-assemblable but not client-computed from
   scratch; frontend still owns toggle (notes: frontend grouping).
5. Windows dev host: native SQLite driver choice pending prebuild check on Node 26 —
   fallback node:sqlite (built-in, FTS5-enabled) documented above.
