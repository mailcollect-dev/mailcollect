# Changelog

All notable changes to MailCollect. Versions are tagged on release branches
(see [docs/RELEASE-FLOW.md](docs/RELEASE-FLOW.md)); GitHub release notes are
derived from the matching section below.

## 1.4.1 — 2026-12-24

### Fixed
- **(shared)**: require https push subscription endpoints
- **(security)**: close white-hat round 3 backend findings
- **(security)**: enforce WS origin at app bridge; CSRF origin passthrough; drop x-powered-by

### Internal
- **(pentest)**: white-hat round 3 report + probes for v1.4 (findings fixed in v1.4.1)
- **(security)**: document v1.4.1 webhook/push egress rules and status
- **(release)**: 1.4.1

## 1.4.0 — 2026-12-24

### Added
- **(backend)**: namespaces, personal webhooks, Web Push, template detection
- **(app)**: post-v1 UI — compare diff, raw rule editor, templates, Web Push, namespaces, personal webhooks
- **(cli)**: add --namespace header wiring and open command
- **(shared)**: post-v1 wire contracts (namespaces, push, templates, webhook owner)

### Internal
- **(status)**: document the v1.4 post-v1 wave
- **(release)**: 1.4.0

## 1.3.0 — 2026-12-23

### Added
- **(cli)**: add create-admin and auth login commands
- **(smtp)**: chaos mode, SMTP_MAX_RECIPIENTS, POP3 anonymous credential, production SMTP_AUTH guard
- **(backend)**: Mailpit-parity analysis pipeline, zip attachments, forward allowlist, env retention, webhook htmlBody
- **(app)**: analysis tab, attachment preview + zip, browser notifications, WS proxy, Nuxt UI v4

### Fixed
- **(security)**: enforce token scope + IPv6 link-local SSRF guard; compose loopback API + docs refresh
- **(security,release)**: immediate revocation, Secure cookies, SMTP auth throttle, dependency overrides, version sync
- **(ci)**: typecheck new analysis/chaos tests and keep compose volumes an array

### Internal
- **(readme)**: link to the project site (mailcollect.dev)
- **(status)**: record the v1.2.0 DCO history fix; drop it from openFindings
- **(deploy)**: app TLS entrypoint, analysis sidecars in compose, Playwright web job
- **(status)**: document the 1.3 parity wave (README, DEPLOYMENT, STATUS)
- **(release)**: 1.3.0
- **(changelog)**: 1.3.0

## 1.2.0 — 2026-12-21

### Added
- **inbox**: arriving mail is inserted into the list immediately (WS/push), replacing the "N new — refresh" pill; the pill survives only as a scroll-to-top affordance when new rows land off-screen
- **inbox**: batch delete for checked messages (confirm modal; per-user soft delete, one DELETE per id with precise ok/failed reporting)
- **brand**: unified app/site brand kit — `BrandMark` component in topbar and auth screens, adaptive favicon, ICO, apple-touch-icon, icon-512

### Fixed
- **release**: Docker Hub listing updates failed with HTTP 405 — the script now uses PATCH (PUT is gone) with the namespace-route fallback and a JWT/Bearer/Basic auth probe
- **app**: live "new mail" flow verified end-to-end (mock + real backend) — arriving messages no longer require a manual refresh

### Internal
- **scripts**: `changelog.mjs` (release-note generator) and richer Docker Hub description error reporting
- **docs**: GitLab flow with release branches adopted (`docs/RELEASE-FLOW.md`); README no longer claims the source stays private

## 1.1.0 — 2026-12-21

### Added
- **web**: Headers tab in the message view (label + value, header-cased), persistable as the preferred tab
- **images**: MIT license and `THIRD-PARTY-NOTICES.md` shipped inside every image (`/app/LICENSE`)
- **Docker Hub**: repository listings are versioned in-repo (`docs/docker-hub/`) and pushed automatically on release

### Fixed
- **web**: Raw MIME view rendered `[object Blob]` (ofetch treated `message/rfc822` as a blob); raw is now fetched as text
- **release**: third-party notices generated from `pnpm-lock.yaml` (previously drifted from the lockfile)

### Changed
- **release**: images publish to Docker Hub only; GHCR packages retired at v1.0.2
- **ci**: DCO sign-off gate; perf probe warmup with a p95 window

## 1.0.2 — 2026-12-20

### Fixed
- **images**: arm64 containers now boot — the backend's tsx/esbuild native binary is installed on the target architecture (runtime-stage install) instead of copying the amd64 binary everywhere; full smoke (SMTP in → API → UI) passes on both architectures
- **images**: `WORKDIR /app/backend` so the standalone backend image resolves `--import tsx`

## 1.0.1 — 2026-12-20

### Added
- **images**: multi-arch (`linux/amd64` + `linux/arm64`) for all three images
- **images**: Docker Hub publishing (`mailcollect/*`, public) alongside GHCR

### Fixed
- **images**: Dockerfiles pin builder stages to `$BUILDPLATFORM` (native compile), fixing the arm64-under-QEMU build crash

### Changed
- **license**: MIT added (v1.0.0 shipped without it)

## 1.0.0 — 2026-12-19

### Added
- First stable release: self-hosted multi-user mail catcher — SMTP ingestion, POP3, rules/filters/visibility, HMAC-signed webhooks, FTS search, retention jobs, folders/labels/star, audit log, Prometheus-style metrics, WS live updates (Fastify + Drizzle + SQLite backend)
- **web**: Nuxt webmail (sandboxed HTML preview, inbox/search) + admin console (users, rules, webhooks, settings, audit), quick-fill demo mode, live/polling badge
- **cli**: `mailcollect` — login, messages/folders/actions, `wait` for scripted ingestion
- **images**: three multi-arch images (`mailcollect`, `mailcollect-app`, `mailcollect-all`) published on every release
