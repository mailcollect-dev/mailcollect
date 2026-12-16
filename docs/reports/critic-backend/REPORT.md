# Backend adversarial critic report — mailcollect

Critic pass: fresh live instance, scripted abuse, JSON artifacts in this directory.
Instance: `DATA_DIR=.critic-be` `HTTP 18081` `SMTP 11026` `MAX_MESSAGE_SIZE=131072` `JOBS_INTERVAL_MS=2000`, node 22 + tsx, dialect sqlite. All scripts in `scripts/` (re-runnable).

## Score: 8.0 / 10 — GATE: FAIL (<8.5: one HIGH contract-exactness bug on the mandated RATE_LIMITED code)

## Check totals (live, scripted)

| Area | Result | Artifact |
|---|---|---|
| Boot, healthz (2 prefixes), /metrics (prom-client) | PASS | 02 |
| REST contract abuse (malformed JSON, wrong CT, schema, unknown routes, 413, SQLi params, unicode/4k-char search, anon guards) | 19/20 PASS (one expectation error on my side: 422-not-415 for text/plain — behavior is contract-valid) | 02 |
| 60-message fixture ingest | 60/60 | 03 |
| Cursor pagination walk (limit=7): 9 pages, exactly 60 distinct ids, stable total, strict desc order | PASS | 04 |
| SMTP abuse: RFC2047 (exact codepoint match, my fixture bug caused initial FAIL — see 05 followup), 8-bit MIME, generated angle-bracket Message-IDs, dup Message-ID → 2 rows, oversize declared → 552 at MAIL FROM, oversize undeclared → 552 after DATA **and nothing stored** (list total 0, file count unchanged), 101 RCPT → 452 exactly at 101st, broken MIME battery (5 payloads) no crash + follow-up ingest 250, traversal attachment (`../../../../evil.txt`) stored content-addressed only — zero files outside dataDir, download + sanitized content-disposition OK | 10/10 (after fixture correction) | 05 |
| 50 parallel SMTP writers | 50/50 rows distinct, health ok | 06 |
| Auth lifecycle: refresh rotation revokes old chain, logout revokes, mc_ token revoke → 401; anon rule flip 50+ → 0 → 50+; hidden message = 404 not 403 (no existence leak); system folder delete+rename refused 403; audit actor = admin id on all login/settings/rule entries; admin routes 401 for anon | 15/15 | 07 |
| Jobs live: retention maxCount=20 → total 124→20 in ≤2 ticks, oldest PAGE fixture gone, on-disk store files 124→20; webhook (anon-bound) delivery 261 ms, **X-MailCollect-Signature verified independently** (hex HMAC-SHA256 of exact posted body), payload carries event+message.id, delivery row ok/200; failing receiver → 3 attempt rows (1,2,3, ECONNREFUSED) with backoff; replay release → new row + correct audit actor; forward without relay → 503 UPSTREAM_UNAVAILABLE strict envelope; forward failure audit-logged; release counters labeled in /metrics | 8/8 | 08 |
| WS: hello on both mounts; 3 concurrent clients (anon, Bearer mc_, ?access_token=JWT); invalid token → upgrade 401; message_ingested pushed to all 3 with MessageSummary shape; visibility-filtered push (anon rule off → anon not pushed, admin pushed, rule_changed broadcast); state_changed targeted to owning user only; terminate() 2 of 3 clients → survivor still pushed, ws_connections gauge cleaned, health ok | 7/7 | 09 |
| Rate limit /auth/login hammer 30× | **FAIL: 429 never emitted** | 10 |
| Log/secret + SQL-surface + fault-isolation audit | 1 MED (JWT in logs), SQL surface clean, fault isolation solid | 11 |

## Ranked issues

### CRITICAL
- None. Zero crashes/uncaught exceptions under the full abuse battery (oversize streams, 101 RCPTs, malformed MIME, 50 concurrent writers, invalid WS upgrades, abrupt disconnects). Wire envelope `{error:{code,message,details?}}` was strictly shaped in every error response observed (except issue H1's wrong code/status).

### HIGH
- **H1 — rate-limit errors answer 500 INTERNAL, never 429 RATE_LIMITED** (api). `@fastify/rate-limit@11.3.0` *throws* the `errorResponseBuilder()` return value; app.ts's builder returns the plain envelope `{error:{…RATE_LIMITED}}` with no `statusCode`/`name`, so errors.ts falls through every branch (`err` has no name/statusCode — pino logs the handler with empty err/type) and maps to `500 {code:'INTERNAL'}`. The `fe.statusCode === 429` branch in errors.ts is dead code with this plugin version. Repro: 21st login in a minute → 500 (codeSequence [20×401, 10×500], body captured in 10-ratelimit.json). Affects every limited route (login 20/min, create-admin 10/min, global 500/min); Retry-After lost. ARCHITECTURE §3 lists RATE_LIMITED as a required code. Fix shape: builder returns an Error with `statusCode: 429` (or route-level `onRateLimit` reply.code(429).send(envelope(…))).

### MED
- **M2 — JWT access tokens leak into pino request logs** via `?access_token=` (WS upgrade path; 6 verbatim JWTs in one run's log). Short TTL mitigates; scrub `access_token` in a pino redactor or move WS auth to subprotocol/first-frame auth.
- **M3 — invalid pagination cursor silently ignored** (`cursor=bogus!!` → 200 first page). Should be VALIDATION 422 for a strictly contractable cursor.

### LOW
- L1: `PATCH /admin/groups/:id` rename answers 501 `INTERNAL` — status/code pair undocumented in §3 (documented in code as a seam limitation).
- L2: text/plain POST bodies reach zod as strings (422) instead of 415 — envelope still strict VALIDATION.
- L3: no admin endpoint to trigger retention `runNow()`; only the 60 s default tick (live instance can wait).
- L4: `/metrics` unauthenticated and rate-limit-exempt (permitted by ARCHITECTURE "optional" but worth gating in prod).
- L5: broken MIME is universally accepted (250) with degraded content — lenient like mailpit; acceptable but silent.

## Contract-exactness notes
- Error envelope shape strict in 100% of observed error responses; SCREAMING_SNAKE codes correct everywhere **except H1** (INTERNAL where RATE_LIMITED mandated).
- WS events match shared WsEvent union (hello, message_ingested w/ MessageSummary, state_changed, rule_changed).
- Webhook wire: `X-MailCollect-Signature` = hex HMAC-SHA256 over exact posted bytes — independently verified.
- Windows ops note (not an app issue): killing the `tsx` CLI wrapper orphans the real node child which keeps ports bound; kill the child pid (Stop-Process) when recycling the server.

## Gate
`score=8.0 gate=8.5 crashes=0 contract_exact=PASS-except-H1 => GATE FAIL`
Fix H1 (+ideally M2) and the module passes cleanly.

---

# Re-verification after fix commit c5a3c37 (same day)

Fresh instance (same env), targeted live batteries: `12-h1m2m3-rerun.json` + reruns of `02`/`03`/`04`/`09`.

| Fix | Live verdict |
|---|---|
| H1 rate-limit | PASS — hammer 30×: exactly 20×401 → 10×**429** `{"error":{"code":"RATE_LIMITED","message":"too many requests"}}` (strict envelope) with `Retry-After: 60`; other routes + healthz unaffected; zero level-50 log noise post-fix |
| M2 log scrub | PASS — REST `?access_token=` and WS query-auth both still work; 0 verbatim JWTs in the whole log (grep `eyJ…` + exact session-token match), `access_token=***` scrub markers present instead; mc_ tokens still never logged |
| M3 cursor | PASS — `cursor=bogus!!` → 400 VALIDATION (strict envelope) on both `/messages` and `/threads`; empty cursor → 400 VALIDATION; issued cursors still page without overlap; full 9-page walk of 60 fixtures unchanged (60/60 distinct) |
| Regression spot-check | boot/healthz ok, full 02 battery unchanged (19/20, the 1 "fail" remains my own 415-vs-422 text/plain expectation), WS 7/7 incl. visibility-filtered push, state_changed targeting, invalid-upgrade 401, abrupt disconnects clean |

## UPDATED SCORE: 9.0 / 10 — GATE: PASS
`score=9.0 gate=8.5 crashes=0 contract_exact=PASS => GATE PASS`

Remaining (previously ranked, unchanged): L1 group-rename 501/INTERNAL; L2 text/plain→422-not-415; L3 no retention `runNow` trigger endpoint; L4 `/metrics` unauthenticated; L5 lenient MIME acceptance (250) — all LOW. Nothing new found in the re-run surface.

