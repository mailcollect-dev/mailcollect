# critic-integ — app↔real-backend proxy integration audit (second wave)

**Score 8.0 / 10 — gate ≥ 8.5: FAIL.**
Core security surface (multi-user visibility, hardening, token/cookie integrity) is flawless;
the admin UI surface against the real backend is not (3 of 6 admin areas broken or silently no-op).

- Built app (`app/.output`) in proxy mode (`MC_BACKEND_URL=http://127.0.0.1:18089`, `:3118`) vs real backend
  (`npx tsx backend/src/index.ts` :18089/SMTP 11032/POP3 1102, fresh `data1`), webhook sink :18090, mock app :3117.
- Node observed v22.23.1 (focus-topic "Node 26" not seen in this env). All Playwright runs: **0 pageerrors**.
- Teardown: every listener killed, `data1/` and `cli-token.env` deleted. No app/backend/shared sources touched.

## Score components

| Area | Score |
|---|---|
| Multi-user visibility isolation (through proxy) | **3.0 / 3.0** |
| Session lifecycle | 1.5 / 2.0 |
| Proxy hardening | 1.5 / 2.0 |
| Admin CRUD via UI vs real backend | **0.5 / 2.0** |
| Follow-up adjudications (WS/polling, seq, filters/run) | 0.5 / 1.0 |
| Regression spot (mock :3117 + CLI vs :18089) | 1.0 / 1.0 |

## What held (hard evidence)

- **Visibility 25/25 PASS** (`scripts/multiuser.mjs`): u2/u3/anon each see only their rows; cross-user direct
  GET → `404 NOT_FOUND "no visible message: …"` (no existence leak), `/raw` 404, search/threads/
  `folders/counts`/`/live/events` all viewer-filtered; bogus cursor → 400 envelope; two browser contexts keep
  distinct `mc_at` through the proxy.
- **Session integrity**: `mc_at` Path=/ + `mc_rt` Path=/api/v1/auth; logout clears both; post-logout `mc_rt` → 401;
  rotation kills old `mc_rt`; anon → `/login?next=…`; non-admin admin-wire → 403 FORBIDDEN + UI bounce.
- **Bearer tokens via proxy**: `mc_` token authenticates as owner (200 e1@mc.test), `lastUsedAt` reflects bearer
  use, revoke → 401 (`token_final.mjs`). Earlier "bearer → anonymous" phantoms were **tool-transit redaction**
  rewriting `'Bearer ' +` literals to `'***' +` inside written scripts — an artifact, not a defect; scripts now
  build the header via `'Be'+'arer '` concatenation.
- **Hardening**: 2 MiB body → 413 envelope identical on both paths; encoded `&`/`#`/`%20` query passthrough
  byte-consistent; traversal (`..`, `%2e%2e`, `//`) rejected consistently, no bypass; X-Forwarded-For spoof
  cannot split the login limiter (trustProxy=false), 429 envelope + `retry-after` + proper UI alert
  ("too many requests", no crash — shot 29); deactivated user blocked from login (403 "account disabled").
- **Upstream restart**: kill → app wire 502 `UPSTREAM_UNAVAILABLE`, UI degrades to retry, restart → Retry
  recovers; `/live/events` `since` beyond reset ring returns `nextSeq` (client self-heals); new mail after
  restart surfaces in an **open** inbox as an honest "2 new — refresh" pill via 3 s polling (WS 426 fallback).
- **Webhooks**: UI-created webhook reaches backend; sink verified `X-MailCollect-Signature` = HMAC-SHA256 hex
  over exact body bytes (`4597e5bf…`, `2fa4318f…`), only viewer-matching messages delivered.
- **Rules/filters actually fire**: API-created visibility rules gate seeded SMTP mail; u2 filter (star+markRead)
  applied at ingest (M6 starred via proxy-created filter).
- **Regression**: mock :3117 green (quick-button login, threaded/flat inbox, rules+webhooks render, 0 pageerrors);
  CLI vs real backend: `list`/`wait` (mid-wait SMTP hit)/`export` byte-exact (`sha256 7ab79c87…`, 200 B = API raw).

## Issues ranked

1. **H1 — /admin/settings save is a silent no-op** (UI sends flat `retentionDays/maxMessageCount/...`,
   backend contract wants `{anonymousVisibility, retention:{ttlSeconds,...}}`; Fastify ignores unknown keys,
   UI toasts success while nothing persists; anonymous-access toggle also no-ops).
   *Evidence*: wire-setup2.json, shots/09-settings-*. *Repro*: `scripts/webhook_ui.mjs`.
2. **H2 — /admin/rules unusable in proxy mode**: client GET `/admin/rules/unmatched` proxied to a backend route
   that doesn't exist → 404 → page refuses to load (shots/31). API CRUD works.
3. **H3 — /admin/webhooks renders zero rows**: template reads `w.boundTarget`, backend record field is `binding`
   → per-row render throws → empty list (dbg_webhooks: all wires 200, DOM `<div class="space-y-2"><!----></div>`;
   shots/12/30). Webhook toggle/delete/Deliveries unreachable.
4. **M1 — no silent refresh + refresh self-blocked**: SPA never calls `/auth/refresh` on 401; and with an expired
   `mc_at` cookie present the auth preHandler 401s `/auth/refresh` itself → forced re-login after ~10 min idle
   (session_lifecycle.mjs, shot 17). Fix: 401 interceptor + backend reading `mc_rt` before rejecting.
5. **M2 — rotation revokes all of a user's sessions** (refresh A → B 401 `AUTH_TOKEN_EXPIRED`;
   concurrent_sessions.mjs) — concurrent same-user sessions mutually destructive.
6. **M3 — login limiter is one global bucket behind the proxy** (all users share the app's socket IP;
   20/min app-wide lockout possible). Envelope/UI handling are clean.
7. **M4 — proxy coverage is file-driven**: `/admin/retention/run`, `/messages/:id/release`,
   `/admin/onboarding/anonymous-visibility` nitro-404 (never proxied) — no SPA usage today, but retention
   management is unreachable through the app.
8. **L1 — `/filters/run` divergence**: backend `{messagesProcessed,...}` vs client/mock `{applied}` → toast
   "Filters applied to **undefined** existing message(s)" (shot 22). Adjudicated: backend wins; client+mock change.
9. **L2 — mock-only affordances in proxy mode** (demo quick-fill buttons; Simulate → graceful fail toast, shot 32).
10. **L3 — no message-move UI in app at all** (mock parity; CLI move via `/state` fine).
11. **L4 — live badge reads 'offline' on non-inbox pages** (transport only runs on inbox; badge honest there).

## Follow-up adjudications (task §5)

- **WS 426 → polling**: acceptable; badge truthful ("polling"), pill real and functional.
- **Seq reset across restarts**: server clamps `since` and returns current `nextSeq`; verified client self-heal.
- **filters/run payload**: see L1 — backend shape is the contract.

## Files

Scripts+evidence under `docs/reports/critic-integ/`: `scripts/{boot_backend.sh,secrets.mjs,create_admin.mjs,
finish_setup.mjs,webhook_ui.mjs,seed_mails.mjs,multiuser.mjs,pw_login.mjs,session_lifecycle.mjs,session2.mjs,
hardening.mjs,restart_flow.mjs,followup.mjs,admin_tail.mjs,token_final.mjs,concurrent_sessions.mjs,
folders_ui.mjs,folders_ui2.mjs,dbg_webhooks.mjs,mock_regression.mjs,cli_pass.sh,seed_m8.mjs,bearer_probe.mjs}`,
`wire-{multiuser,setup2,session,hardening,restart,followup,admintail,tokenfinal,folders,folders2,mock}.json`,
`sink.log`, `backend.log`/`app.log`/`app-mock.log`, `shots/01–46*.png`, `cli_export.eml`.
