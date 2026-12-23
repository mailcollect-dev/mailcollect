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
