# MailCollect

<img src="docs/assets/brand/logo-horizontal-light-800.png" alt="MailCollect" width="360">

**Self-hosted, multi-user mail catcher.** SMTP in → webmail, admin console, CLI, rules, webhooks out. Mailpit-class ergonomics for local/dev testing, with real accounts, visibility rules, retention and audit when you need it to behave like a mail system.

[![CI](https://github.com/mailcollect-dev/mailcollect/actions/workflows/ci.yml/badge.svg)](https://github.com/mailcollect-dev/mailcollect/actions/workflows/ci.yml)
[![Website](https://img.shields.io/badge/Website-mailcollect.dev-blue)](https://mailcollect.dev)
[![Release](https://img.shields.io/github/v/release/mailcollect-dev/mailcollect)](https://github.com/mailcollect-dev/mailcollect/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

![MailCollect inbox](docs/reports/docker-v1-compose-login.png)

## Quickstart

Images are published to **Docker Hub** (`mailcollect/*`, public — no login).

One container with the full stack (UI + API + SMTP + CLI) — ideal for local/testing:

```bash
docker run -d --name mailcollect -p 3000:3000 -p 1025:1025 -v mc-data:/data \
  mailcollect/mailcollect-all:latest
open http://localhost:3000          # send test mail to port 1025
```

Production pairing (backend + UI + optional direct API/POP3) — the included compose file:

```bash
docker compose up -d                # UI :3000 (proxies /api/v1) + SMTP :1025; API on 127.0.0.1:8080
```

No auth configured → the UI boots in zero-config catch-all mode (anonymous inbox + quick-fill demo). Create an admin from the setup screen, with `mailcollect create-admin` (works at any time: bootstraps the first admin, or adds another admin with an admin API token `--token`), or `POST /api/v1/auth/create-admin`.

From the CLI:

```bash
mailcollect auth login --base-url http://localhost:8080 --email you@example.com
mailcollect create-admin --email you@example.com            # bootstrap, or with --token for an extra admin
mailcollect messages list --limit 5 --json
mailcollect wait --subject deploy --timeout 60 --json   # scriptable ingestion
```

## What it does

- **Ingestion** — SMTP (`:1025`) with strict-ish parsing plus lenient salvage for junk mail; size/RCPT/command caps; raw EML stored on disk, metadata in SQLite (duplicate Message-IDs stay separate rows — no dedup, by design).
- **Webmail** — inbox/search/thread-ish message view, sandboxed HTML preview (`iframe sandbox` + CSP: no scripts, remote images rewritten to placeholders), attachments, folders/labels/star, keyboard-friendly multi-select, move/undo.
- **Users & visibility** — multiple accounts; visibility rules decide what each user can see; admins see everything; audit log of admin actions.
- **Multiple inboxes / namespaces** — isolated message stores (list/search/detail/threads/rules/webhooks scoped per namespace; WebSocket/live events are filtered by the message's namespace rules and membership). New mail is routed by recipient domain (`recipientDomains`); clients pick a namespace with `X-MailCollect-Namespace: <slug>` or `?namespace=<slug>` (CLI: `--namespace`, UI: topbar picker when you have access to more than the `default` namespace). Admins manage namespaces + non-admin membership at **Admin → Namespaces** (`/api/v1/admin/namespaces`).
- **Rules & filters** — allow/deny rules (subject/from/to/attachments…), saved filters, an "unmatched messages" workbench; the rule editor also offers a **raw YAML/JSON** mode for the same rule document.
- **Templates, comparisons & raw editing** — ingest-time **template detection** (sender domain + structural skeleton) groups near-identical mail (`GET /api/v1/templates`, inbox **Templates** toggle, `template` block in the analysis view); **compare** two messages side-by-side with a line/word diff (`/compare?a=<id>&b=<id>`); message raw view supports JSON/YAML editing of the payload in the UI.
- **Automation** — HMAC-SHA256-signed webhooks with per-binding secrets, SSRF-guarded delivery (link-local/IMDS refused; payload carries full text + HTML content), **personal per-user webhooks** (`/api/v1/webhooks`, `/webhooks` UI — fire only for messages visible to an enabled owner, scoped to the owner's namespace; personal targets must be public http(s) hosts — loopback/RFC1918/link-local are refused with DNS pinning, while admin webhooks keep the loopback self-test allowance), WebSocket live updates (or documented polling fallback), REST API (`/api/v1/*`) with the same contracts the UI and CLI use.
- **Analysis (Mailpit parity)** — async per-message analysis shown in a message **Analysis** tab: **Link Check** (status codes, redirect chains, malformed URLs; SSRF-guarded; per-instance toggle), **HTML client-compatibility score**, optional **Rspamd spam scoring** and optional **Chromium screenshots** (desktop + mobile) via the `analysis` compose profile — each degrades cleanly when its sidecar is absent, with a per-message re-run button.
- **Attachments & notifications** — inline image thumbnails, browser-native PDF preview, per-attachment download, download-all-as-`.zip`; optional per-browser desktop notifications on arrival (click to open) and **full Web Push** (service worker `public/sw.js` + VAPID + per-user filtering criteria — works with the tab closed; `GET /api/v1/push/config`, `POST/DELETE /api/v1/push/subscribe`, `PATCH /api/v1/push/criteria`; subscription endpoints must be `https:` public addresses — DNS-pinned, non-public targets refused — max 10 per user).
- **MCP (AI agents)** — opt-in agent endpoint (`MCP_ENABLED=1`) at `POST /api/v1/mcp` (Streamable HTTP, MCP SDK v2): 10 read tools — list/get/search, `wait_for_message` (backlog-first, woken by the in-process ingest bus), `get_analysis` (links / compatibility / spam / template, screenshot pixels on demand via `get_screenshot`), `get_attachment`, folders, namespaces, templates — plus 4 write tools only with `MCP_ALLOW_WRITE=1`; same `mc_*` token / anonymous auth, visibility and namespace rules as the REST API, nothing to install. Design + tool reference: [docs/MCP.md](docs/MCP.md).
- **Ops** — retention jobs (admin policy or `RETENTION_*` env fallback), `/healthz` + `/metrics` (optional token), graceful SIGTERM drain, POP3 (`:1100`, disable with `POP3_PORT=0`; optional shared anonymous credential), optional web-UI TLS via mounted cert + env vars, SMTP chaos mode (`SMTP_CHAOS`) for exercising sender retry paths, structured JSON logs.

## Configuration

Everything is env-var driven; sane zero-config defaults in bold.

| Variable | Default | Purpose |
|---|---|---|
| `DATA_DIR` | **`./.data`** (container: `/data`) | DB + raw EML + generated `jwt.secret` — one volume to back up |
| `DB_URL` | **`sqlite://$DATA_DIR/mailcollect.db`** | `postgres://…` switches to PostgreSQL (dual-dialect; migrations run on boot) |
| `HTTP_PORT` / `SMTP_PORT` / `POP3_PORT` | **8080 / 1025 / 1100** (`0` disables) | listeners |
| `HTTP_HOST` / `SMTP_HOST` | **`127.0.0.1`** (images: `0.0.0.0`) | bind addresses for HTTP/WS and SMTP |
| `MAX_MESSAGE_SIZE` | **`10485760`** (10 MiB) | SMTP SIZE limit + ingest cap |
| `SMTP_TLS_CERT` / `SMTP_TLS_KEY` | *(unset = no STARTTLS)* | PEM file paths for opportunistic STARTTLS on the SMTP port |
| `SMTP_MAX_RECIPIENTS` | **100** | max RCPT TO recipients per message |
| `SMTP_CHAOS` | *(unset = off)* | chaos mode fault injection, e.g. `drop=0.05,tempfail=0.05,permfail=0.02,slow=0.05,slow_ms=2000` (probabilities 0..1; every injected fault is logged) |
| `POP3_HOST` / `POP3_TIMEOUT_MIN` / `POP3_MAX_CONNECTIONS` | **127.0.0.1 / 10 / 64** | POP3 bind address, idle timeout (minutes), concurrency cap |
| `POP3_ANONYMOUS_PASSWORD` | *(unset = disabled)* | shared password for `USER anonymous` / `anonymous@mailcollect.invalid` POP3 access to the anonymous mailbox |
| `JWT_SECRET` | *generated per instance* (random, persisted in `DATA_DIR/jwt.secret`) | token signing — set explicitly for multi-instance setups; **required** when `NODE_ENV=production` |
| `JWT_ACCESS_TTL` | **10m** | access-token lifetime |
| `MC_CORS_ORIGINS` | *(deny all)* | comma-separated browser-origin allowlist; the app is same-origin by design — only set this for a separate frontend |
| `MC_BACKEND_URL` | *(unset = app demo mocks)* | UI container proxy mode: forwards `/api/v1/*` to the backend |
| `MC_TRUST_PROXY` | **off** | trust `X-Forwarded-For` for rate-limit buckets — pair 1-hop with a front proxy that sets it |
| `MC_COOKIE_SECURE` | **auto** | session-cookie `Secure` attribute: auto = on when the request is HTTPS (`X-Forwarded-Proto: https` or direct TLS), off for plain-HTTP localhost; force with `1`/`true` or `0`/`false` |
| `MC_FORWARD_RELAY` | *(unset = off)* | `host:port` outbound relay for `forward` release (replay always re-enters the local SMTP listener); `forward` answers 503 `UPSTREAM_UNAVAILABLE` while unset |
| `MC_FORWARD_ALLOWLIST` | *(unset = any recipient)* | comma-separated forward-recipient allowlist: exact addresses (`qa@example.com`), `@domain` entries or bare domains (`partner.example` matches subdomains); unlisted recipients are refused with 403 before the relay is contacted |
| `RETENTION_TTL_SECONDS` / `RETENTION_MAX_COUNT` / `RETENTION_MAX_SIZE_BYTES` | *(unset = keep forever)* | retention policy fallback used when no admin policy is saved (admin settings win when set) |
| `RSPAMD_URL` | *(unset = off)* | Rspamd sidecar base URL for spam scoring (`/checkv2`); enables the spam analysis panel (`analysis` compose profile) |
| `CHROMIUM_CDP_URL` | *(unset = off)* | Chromium CDP HTTP endpoint for message screenshots (`analysis` compose profile; `http://chromium-renderer:9222`) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | *(auto-generated + persisted on first use)* | Web Push VAPID credentials (`VAPID_SUBJECT` defaults to `mailto:admin@mailcollect.local`); leave unset to auto-generate and persist in settings, or set explicitly for stable keys across restarts |
| `HTTPS_CERT` / `HTTPS_KEY` | *(app container; unset = plain HTTP)* | PEM paths — the app entrypoint terminates HTTPS on `PORT` and forwards to Nitro (sets `X-Forwarded-Proto: https`, tunnels WebSocket upgrades) |
| `JOBS_INTERVAL_MS` | **`60000`** | tick interval for the retention + webhook-delivery workers (values < 1000 ignored) |
| `LOG_LEVEL` | **`info`** | pino log level |
| `METRICS_TOKEN` | *(open)* | bearer token gate for `/metrics` |
| `MCP_ENABLED` | **off** | expose the MCP endpoint at `/api/v1/mcp` (Streamable HTTP, MCP 2026-07-28) for AI agents — nothing to install; see [docs/MCP.md](docs/MCP.md) |
| `MCP_ALLOW_WRITE` | **off** | with `MCP_ENABLED`, register the 4 state-changing MCP tools (`set_message_state`, `move_message`, `delete_message`, `rerun_analysis`); default is read-only |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | *(unset)* | optional first-admin bootstrap at boot |
| `SMTP_AUTH` | **off** | require SMTP auth; **must be `true` when `NODE_ENV=production`** (the backend refuses to boot otherwise — an unauthenticated catcher is an open relay) |
| `MAILCOLLECT_BASE_URL` / `MAILCOLLECT_TOKEN` / `MAILCOLLECT_NAMESPACE` | — | CLI defaults (namespace also settable with `--namespace`, plus `mailcollect open <id>` to open a message in the web UI) |

## Architecture at a glance

```
SMTP :1025 ─┐                       ┌─ Nuxt UI :3000 (SSR + /api/v1 proxy, WS or polling)
            ├─ backend (Fastify) ───┤
mail via    │   SQLite + FTS5       ├─ REST /api/v1 (users, messages, rules, webhooks…)
the world ──┘   raw EML on disk     └─ POP3 :1100 · webhooks out · metrics
```

Monorepo: `backend/` (Fastify + Drizzle + node:sqlite), `app/` (Nuxt + Nuxt UI), `cli/` (commander), `shared/` (zod contracts every surface reuses), `harness/` (contract/integration suites). Details: [ARCHITECTURE.md](ARCHITECTURE.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Releases & images

Multi-arch (`linux/amd64` + `linux/arm64`) images publish automatically on every GitHub release to `docker.io/mailcollect/…` (public):

| Image | Contents |
|---|---|
| `mailcollect` | backend + CLI |
| `mailcollect-app` | Nuxt UI (`MC_BACKEND_URL` for proxy mode) |
| `mailcollect-all` | full dev/test stack in one container |

## Development

```bash
pnpm install
pnpm run typecheck                     # all packages
pnpm --filter @mailcollect/backend exec vitest run   # backend 444 tests
pnpm --filter @mailcollect/app exec vitest run --config vitest.config.ts
node harness/run-all.mjs --mode mock   # contract suites (api/cli)
node harness/run-all.mjs --mode web --base-url http://127.0.0.1:3137  # Playwright web suite
```

Module status and verification evidence live in [docs/STATUS.json](docs/STATUS.json) and `docs/reports/`.

## Security

The shipped containers went through two full pentest rounds (OWASP-shaped matrix + white-hat source-assisted) with every finding fixed and re-verified — CORS deny-by-default, per-instance JWT secrets (no published defaults), SSRF/IMDS egress guard, WebSocket origin check, security headers on both layers, `--prod`-only runtime images, refresh-token replay kill, login/POP3 throttles. Methodology, evidence and residual risk: [docs/reports/pentest/](docs/reports/pentest/).

Found a vulnerability? Please report it via a private security advisory on GitHub rather than a public issue.

## License & notices

MIT — see [LICENSE](LICENSE). Every published image also carries the grant and
the full dependency notice list **inside the image** (`/app/LICENSE`,
`/app/THIRD-PARTY-NOTICES.md`) and is labelled
`org.opencontainers.image.licenses=MIT`: MIT's notice clause travels with the
binaries, not only with a source tree.

- Dual-license elections, required attributions and the copyleft audit:
  [docs/THIRD-PARTY.md](docs/THIRD-PARTY.md)
- Regenerate the notices after a dependency change: `pnpm run notices`
  (CI fails on a stale file)
- Contributions are DCO-signed (`git commit -s`) — [CONTRIBUTING.md](CONTRIBUTING.md)
- The source and the images are both public: every published image corresponds
  to a tagged release of this repository, and both carry the same MIT grant.
