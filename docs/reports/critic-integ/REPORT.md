# critic-integ run-2 — re-score after integ-fix2 (commits 7d3836b + f86dce2)

**Score 9.5 / 10 — gate ≥ 8.5: PASS.** (run-1: 8.0 FAIL; run-1 artifacts preserved as `*_run1.*` + `shots_run1/`.)

All nine previously failing findings were re-verified adversarially against a rebuilt app
(`pnpm exec nuxt build`, 39.4s) and real backends — **every H/M/L that gated run-1 is RESOLVER-VERIFIED.**
Zero pageerrors in every browser run this wave.

## Stacks
- main: backend :18089 (data2, JWT 600) / SMTP :11032 + built app proxy :3118 + webhook sink :18090
- expiry: backend :18099 (data3) **JWT_ACCESS_TTL=60** + app :3119
- trust-proxy: backend :18098 (data4) **MC_TRUST_PROXY=1** + app :3120
- mock: :3117 (no MC_BACKEND_URL)
Teardown: all listeners killed; `data2/`, `data3/`, `data4/`, `cli-token.env` deleted.

## Prior findings → verdicts (evidence = scripts + wire JSONs + shots under this dir)

| ID | Finding | Verdict | Proof |
|---|---|---|---|
| H1 | settings silent no-op | **RESOLVED** | UI save persists `retention.ttlSeconds=2592000`; anonymous toggle persists both ways; flat `{retentionDays}` → **422 VALIDATION "Unrecognized key"**; unknown key also 422 (`run2_settings`, shots 50–51) |
| H2 | rules page broken | **RESOLVED** | page renders + "match no rule" alert; `/admin/rules/unmatched` → `{count,shown}`; **UI-created rule (allow u2, subject contains 'ui fired v2') made a fresh SMTP mail visible to u2**; UI toggle-off removes visibility (query-time); UI delete removes (`run2_rules_b`, shots 52–55) |
| H3 | webhooks zero-rows | **RESOLVED** | rows render w/ binding labels (u2@mc.test, anonymous), Deliveries drawer ok/200, UI create+delete work; **sink HMAC-SHA256 verified 5/5 + 1/1**, anonymous-bound webhook received only 'public notice', zero 'topsecret' (`run2_webhooks`, shots 56–58) |
| M1 | no silent refresh / refresh self-401 | **RESOLVED** | TTL=60 stack: expired mc_at → 401 signal kept (cookie Max-Age=600); **`/auth/refresh` WITH expired mc_at → 200** (was 401); logout with expired mc_at → 200 then chain dead; no cookies → 401 AUTH_REQUIRED; SPA: login → 75 s idle → navigate → backend log shows exactly **one** POST /auth/refresh, page keeps working, no /login bounce (shot 60) |
| M2 | rotation killed all sessions | **RESOLVED** | both chains rotate; replay 401 + kills **only** that chain; sibling chain still 200 (`run2_concurrent`) |
| M3 | shared limiter bucket | **RESOLVED (as designed)** | MC_TRUST_PROXY=1: 24 rotating first-XFF clients → 0×429; same XFF → 429@21 envelope. Default off: rotating XFF still shares bucket, 429@21 + retry-after=60 — spoof stays inert (`run2_xff`, `run2_misc2`) |
| M4 | nitro-404 unproxied routes | **RESOLVED** | catch-all: retention/run → 200 `{removed,byAge,…}` through app; unknown route → shared NOT_FOUND envelope (proxy: backend "no route:"; mock: "No mock handler and no proxy target"), never HTML |
| L1 | 'undefined' filters toast | **RESOLVED** | canonical `{messagesProcessed,messagesChanged,filtersApplied}` in proxy AND mock; toast "Filters ran on N message(s)", no 'undefined' (shot 62) |
| L2 | mock-only UI in proxy | **RESOLVED** | proxy /login: 0 demo buttons/0 hint; mock: 3 buttons + hint; `setup-status {proxyMode:true}`; no Simulate/dev on proxy /admin/settings (shot 64) |
| L4 | badge 'offline' off-inbox | **RESOLVED** | proxy badge 'polling' on /settings and /inbox; mock 'live' on inbox and /admin/users |
| L3 | no message-move UI (both modes) | OPEN — unchanged mock-parity gap, not a proxy defect |

## Regression spot (all green)
- Visibility core re-run: **25/25 PASS** (`multiuser.mjs` on data2) incl. leak-free 404s, search/threads/counts/live filtering, cursor abuse.
- 429 envelope + retry-after through proxy; webhook HMAC 6/6 at sink.
- CLI vs :18089: `list`, `wait` (hit seeded mid-wait), `export` **byte-exact** (sha256 22d5fe60b238f328…, 196 B = API raw).
- Mock :3117 threaded inbox, canonical filters/run, envelope, badge; 0 pageerrors.

## New minor findings (none gate)
- **N1 (nit)** — expiry-triggering SSR navigation to a deep link recovers the session but lands on /inbox instead of `next=/admin/users` (wire-expiry-spa-run2).
- **N2 (nit)** — with MC_TRUST_PROXY=1 the trusted first XFF is fully client-supplied; rotating it mints unlimited limiter buckets (proven M3t3). Only safe when backend is single-hop behind the app (documented in code comment; default off).
- **N3 (nit)** — strictObject adopted for settings but VisibilityRuleCreateRequest still silently drops unknown keys (e.g. `name`).
- **N4 (nit)** — webhook dialog defaults to `boundKind='rule'` with empty target → first Create click shows inline "invalid webhook".

## Why 9.5, not higher
Security-critical surface is now demonstrably correct end-to-end (visibility 3.0/3.0, admin CRUD 2.0/2.0,
follow-ups 1.0/1.0, regression 1.0/1.0). Half a point withheld for the session/deep-link loss (N1),
the trust-proxy spoofing caveat needing deployment-doc attention (N2), and the schema-strictness
inconsistency (N3).
