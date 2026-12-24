# Deployment notes

## Login rate limiting behind the app proxy (nits N2)

The app server (`app/server/utils/backendProxy.ts`) behaves like nginx and
**always appends the real client IP to `X-Forwarded-For`** when it forwards to
the backend. The backend consults XFF for the login/create-admin limiter
buckets **only** when `MC_TRUST_PROXY=1`; by default it buckets on the socket
IP.

Recommended pair:

- the app proxy always sets XFF (built-in, no config), and
- set backend `MC_TRUST_PROXY=1` **only when the app proxy is the sole ingress**
  to the backend (single-hop deployment; the backend port is not otherwise
  reachable).

Caveat: with `MC_TRUST_PROXY=1` the first XFF entry is fully client-supplied on
that hop, so a client that rotates XFF values can mint unlimited limiter
buckets (proven in `docs/reports/critic-integ/`, M3t3). That is exactly why the
flag stays off by default: if anything other than the trusted app proxy can
reach the backend directly, leave `MC_TRUST_PROXY` unset and accept socket-IP
bucketing.

## Session-cookie `Secure` flag (deep-check #7)

`mc_at` / `mc_rt` get the `Secure` attribute automatically when the client-facing
request is HTTPS: either the backend socket is TLS or the request carries
`X-Forwarded-Proto: https` (the app proxy forwards that header, so a TLS
terminator in front of the UI enables it without config). Plain
`http://localhost` keeps working. Force it with `MC_COOKIE_SECURE=1`
(1/true/yes/on) or explicitly disable with `MC_COOKIE_SECURE=0`
(0/false/no/off) — set `1` if your TLS terminator strips `X-Forwarded-Proto`.

## v1 Docker images (built on every GitHub release)

The release workflow (.github/workflows/release.yml) publishes three
multi-arch (amd64+arm64) Docker Hub images per release (tags: release
semver + latest) — `mailcollect/mailcollect`, `mailcollect/mailcollect-app`,
`mailcollect/mailcollect-all` (public, no login). The old
`ghcr.io/mailcollect-dev/*` packages are frozen at v1.0.2.

- `mailcollect/mailcollect` — backend: HTTP API + WS + SMTP
  catcher, with the `mailcollect` CLI available via `docker exec`.
- `mailcollect/mailcollect-app` — the Nuxt UI, pointed at the
  backend with `MC_BACKEND_URL` (server-side passthrough; see
  docs/reports/app-backend/NOTES.md). Without that env it runs the in-memory
  demo mocks (eval only — nothing persists).

Recommended single-host deployment is `docker compose up`: compose builds/
runs the pair, wires `MC_BACKEND_URL=http://mailcollect:8080`, exposes the UI
on :3000 and SMTP on :1025, mounts the `mc-data` volume (THE backup unit), and
sets `MC_TRUST_PROXY=1` on the backend — correct only because the app container
is the sole **remote** ingress: the compose file publishes the backend API on
host loopback only (`127.0.0.1:8080:8080`), so other machines cannot reach it
directly (see N2 above; if you change that mapping to `"8080:8080"`, also set
`MC_TRUST_PROXY: "0"`). Single
replicas only; the backend is a single-process product boundary.

## All-in-one dev container (single image, easiest local testing)

`mailcollect/mailcollect-all` runs backend + UI in ONE container
(supervisor: docker/launch-all.mjs — either process dying stops the
container; SIGTERM drains both). Dev/test convenience; production stays the
split compose pair.

    docker run -d --name mailcollect-dev -v mc-data:/data \
      -p 3000:3000 -p 1025:1025 mailcollect/mailcollect-all

One HTTP origin: UI at :3000, API at :3000/api/v1 (bearer mc_ tokens work
through the UI proxy too), SMTP catcher on :1025, first admin via the setup
wizard. `docker exec mailcollect-dev mailcollect …` uses the in-container
API at 127.0.0.1:8080. Optionally also map `-p 8080:8080` for direct API/WS
(real WS /live instead of polling) — if you do, pass `-e MC_TRUST_PROXY=0`
since clients can then reach the backend without the XFF-appending proxy.
/data volume semantics identical to the backend image (it IS the database).

## CORS (pentest PT-01)

The API sends NO cross-origin headers by default; browser access is
same-origin through the app proxy (:3000). If you host a custom frontend on
another origin, allowlist it explicitly: `MC_CORS_ORIGINS=https://app.example`
(comma-separated). Never wildcard this with credentials — cookie auth +
reflected CORS = cross-site data theft (see docs/reports/pentest/REPORT.md).

## Web UI TLS (mounted cert + env vars)

Mailpit parity: the app container can terminate HTTPS itself instead of
sitting behind a reverse proxy. Mount PEM files and set both env vars on the
`mailcollect-app` service:

    HTTPS_CERT: /etc/mailcollect/tls/fullchain.pem
    HTTPS_KEY:  /etc/mailcollect/tls/privkey.pem
    # optional internal port Nitro listens on (default 3001):
    # APP_INTERNAL_PORT: "3001"

`docker/app-entry.mjs` then starts the Nitro server on `127.0.0.1:$APP_INTERNAL_PORT`
and terminates TLS on `HOST:PORT`, adding `X-Forwarded-Proto: https` (so session
cookies become `Secure` automatically) and the client IP to `X-Forwarded-For`,
and tunnels WebSocket upgrades so `/api/v1/ws` keeps working. Without the env
pair the entrypoint behaves exactly as before (plain HTTP). The healthcheck
(`/app/healthcheck.mjs`) probes HTTPS when the pair is set. Note: with TLS on
the app container, the only ingress is still the app proxy — keep the backend
API on loopback (`127.0.0.1:8080:8080`) and `MC_TRUST_PROXY: "1"`.

## Analysis sidecars (Link Check, spam scoring, screenshots)

Per-message analysis (message detail → **Analysis** tab) runs asynchronously
on ingest and stores one JSON row per kind in `message_analysis`:

- **Link Check** — always available (toggle in Admin → settings →
  `linkCheckEnabled`, default on). Extracts http(s) links from the HTML + text
  parts, fetches up to 20 links (4 s timeout, max 5 redirects), records status
  codes, redirect chains, errors and malformed URLs. Outbound requests go
  through the same private/link-local/IMDS address guard as webhooks; blocked
  hosts are reported without being fetched.
- **HTML client-compatibility score** — pure local static analysis (no
  network, no sidecar).
- **Spam scoring (Rspamd)** — enable by setting `RSPAMD_URL` on the backend
  and starting the analysis profile:

      docker compose --profile analysis up -d
      # backend env: RSPAMD_URL=http://rspamd:11332

  The job POSTs the raw message to Rspamd `/checkv2` and stores score, action
  and rule hits. Any error is stored as `available:false` (ingest never fails).
- **Screenshots (Chromium)** — enable with
  `CHROMIUM_CDP_URL=http://chromium-renderer:9222` on the backend and the same
  profile. The job connects over CDP (playwright-core, no bundled browser),
  renders the HTML body at 1280×800 and 390×844 with remote resources blocked,
  and stores PNGs as base64 in the analysis row. Unreachable renderer =
  `available:false` and the UI shows a hint.

Each feature degrades cleanly when its env var is absent; the Analysis tab
labels what is not configured. **Re-run analysis** (
`POST /api/v1/messages/:id/analysis/rerun`) recomputes every configured step.

## SMTP chaos mode

`SMTP_CHAOS` injects deliberate failures so you can test a sender's retry and
bounce handling. Off unless at least one probability is configured:

    SMTP_CHAOS=drop=0.05,tempfail=0.05,permfail=0.02,slow=0.05,slow_ms=2000

- `drop` — connection closed after `DATA` with no reply (before the message is accepted)
- `tempfail` — 451 after `DATA` (sender should retry later; nothing stored)
- `permfail` — 550 at `MAIL FROM`
- `slow` — delayed `MAIL FROM` response by `slow_ms` (default 2000)

Every injected fault is logged (`smtp chaos injected`). Never enable this on
a catcher real senders depend on.

## Forward allowlist and anonymous POP3

- `MC_FORWARD_ALLOWLIST` guards the `forward` release action (Mailpit-style
  protection against a dev instance mailing real customers): comma-separated
  exact addresses (`qa@example.com`), `@domain` entries or bare domains
  (`partner.example` also matches `*.partner.example`). Unlisted recipients get
  `403 FORBIDDEN` before the relay is contacted. Unset = any recipient (same as
  before).
- `POP3_ANONYMOUS_PASSWORD` enables the shared anonymous POP3 credential
  (`USER anonymous` or `USER anonymous@mailcollect.invalid` + that password).
  Visibility rules still apply to the anonymous mailbox; unset = disabled.

## Production SMTP_AUTH and retention env fallback

- `NODE_ENV=production` now refuses to boot unless `SMTP_AUTH=true` (or a
  truthy equivalent) — an unauthenticated catcher on `0.0.0.0:1025` is an open
  relay. Local/development mode stays open by default.
- Retention can be configured without calling the admin API:
  `RETENTION_TTL_SECONDS`, `RETENTION_MAX_COUNT`, `RETENTION_MAX_SIZE_BYTES`.
  These env values are used only when no policy is saved in admin settings
  (admin settings always win, including clearing them to "keep forever" requires
  saving a policy). `SMTP_MAX_RECIPIENTS` overrides the 100-recipient cap.


## Web Push, namespaces and personal webhooks (1.4)

- **Web Push**: set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`
  on the backend for stable push credentials across restarts; when unset the
  backend generates a key pair on first use and persists it in settings.
  Browsers subscribe from **Settings → Background push notifications**
  (service worker `sw.js` is served by the app image); the backend worker
  delivers only messages visible to the subscriber and matching the
  per-user criteria.
- **Namespaces**: admins create namespaces with recipient domains under
  **Admin → Namespaces** (API `/api/v1/admin/namespaces`). SMTP RCPT TO
  addresses matching a namespace's domains land in that namespace's isolated
  message store; everything else stays in `default`. Pass
  `X-MailCollect-Namespace: <slug>` (or `?namespace=<slug>`); non-admins need
  a membership row. CLI: `--namespace <slug>` / `MAILCOLLECT_NAMESPACE`.
- **Personal webhooks**: signed-in users manage their own webhooks at
  `/webhooks` (API `/api/v1/webhooks`); they are namespace-scoped and only
  fire for messages an enabled owner can see. Personal targets are restricted
  to public http(s) hosts (loopback, RFC1918, link-local and ULA refused;
  DNS is resolved once and pinned). Admin webhooks remain under
  `/admin/webhooks` and keep the loopback self-test allowance. Put the
  backend on an egress-restricted network as defense in depth.
- **Web Push subscriptions**: endpoints must be `https:` URLs; the worker
  refuses non-public addresses (DNS-pinned) and skips disabled accounts. Each
  user may register at most 10 subscriptions.
- **Reverse proxy**: preserve the browser `Host` and `Origin` headers when
  fronting the app (the app proxy rewrites `Origin` to the backend base only
  for its own origin, so the backend CSRF guard still rejects foreign origins).

## MCP endpoint for AI agents (`MCP_ENABLED` / `MCP_ALLOW_WRITE`)

The backend can expose an **MCP (Model Context Protocol) server** at `POST /api/v1/mcp`
(Streamable HTTP, stateless). It is **off by default**; when off the route does not exist
(404). Design and tool reference: [`docs/MCP.md`](MCP.md).

```bash
# enable on the all-in-one container
docker run -d --name mailcollect -p 3000:3000 -p 1025:1025 -v mc-data:/data \
  -e MCP_ENABLED=1 mailcollect/mailcollect-all:latest
# optional: also register the 4 state-changing tools (default is read-only)
#   -e MCP_ALLOW_WRITE=1
```

- **Provisioning the token (out-of-band, once per agent):** the MCP endpoint never mints
  or returns credentials to an unauthenticated caller — `POST /api/v1/auth/tokens` needs
  an authenticated user. On a fresh instance:
  1. Create the first admin account if none exists: `ADMIN_EMAIL` + `ADMIN_PASSWORD` on
     first boot, the `/setup` wizard, or
     `mailcollect create-admin --email you@example.com --password '<8+ chars>'`
     (`POST /api/v1/auth/create-admin` is open only while no admin exists; adding another
     admin later needs an admin token via `--token`).
  2. Sign in once for a session credential (10-minute JWT): log in at the UI, or
     `mailcollect auth login --base-url http://localhost:8080 --email you@example.com --password '<pw>'`
     — the CLI prints the JWT to stdout and does not persist it; pass it via
     `MAILCOLLECT_TOKEN` for the next step.
  3. Mint the agent's token: the **API tokens** card on the `/settings` page, or
     `MAILCOLLECT_TOKEN=<session JWT> mailcollect tokens create "agent" --scopes user`,
     or `POST /api/v1/auth/tokens` with the session bearer and body
     `{ "label": "agent", "scopes": "user" }` (optional `expiresAt`). The plaintext
     `mc_…` token is returned exactly once; only an argon2 hash is stored.
  4. Put it in the MCP host configuration (header `Authorization`, scheme `Bearer`, value
     = the token). It is never a tool argument, never returned by a tool, never shown to
     the model; revoke or rotate with `mailcollect tokens delete <id>` or the UI.
- **Client setup (nothing to install):** point a Streamable-HTTP-capable MCP host at
  `https://<host>/api/v1/mcp` with the `Authorization` header. Send
  `X-MailCollect-Namespace: <slug>` to change the default namespace. A zero-config
  instance with anonymous access enabled answers without a token (same access model as
  the web UI) — nothing to provision.
- **Auth / access:** the route lives under `/api/v1`, so the existing authenticate
  preHandler, CSRF guard, rate limit, visibility rules and namespace resolution apply.
  Auth failures are the API's normal 401/403 JSON error envelope (no OAuth discovery —
  browser-based MCP connectors are not supported; use desktop/CLI agents that can send a
  static header). Cross-origin browser requests are refused (Origin-vs-Host guard).
- **Read-only by default:** without `MCP_ALLOW_WRITE=1` the write tools
  (`set_message_state`, `move_message`, `delete_message`, `rerun_analysis`) are not even
  advertised. Admin surfaces and `messages/:id/release` are never exposed.
- **Reverse proxies:** progress notifications during `wait_for_message` switch the
  response to SSE. Disable buffering for `/api/v1/mcp` (`proxy_buffering off` /
  `X-Accel-Buffering: no` on nginx) and keep `proxy_read_timeout` above the wait budget
  you allow (the tool default is 30 s, cap 120 s; nginx defaults to 60 s). Clients that
  do not ask for progress receive the response as a single body once the wait ends.
- **Security posture:** enabling the endpoint exposes exactly what the REST API already
  exposes to the same caller (tokens see only what their user sees; anonymous is governed
  by the visibility rules). Options that help in shared deployments: restrict anonymous
  access, use user-scope tokens with expiry, keep `MCP_ALLOW_WRITE` off, and keep the
  endpoint behind the same TLS/reverse-proxy as the API.

