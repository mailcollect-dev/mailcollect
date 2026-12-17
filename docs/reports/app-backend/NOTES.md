# app ↔ real-backend live integration (MC_BACKEND_URL passthrough)

## What was added

**1 new file + guarded handlers, all under `app/server/**` only:**

- `app/server/utils/backendProxy.ts` — env-gated reverse proxy (`proxyToBackend(event)`, `backendBaseUrl()`).
- Codemod inserted the guard `if (await proxyToBackend(event)) return` as the **first statement** of every `defineEventHandler` under `app/server/api/v1/**` and `app/server/routes/**`: **55 guarded handlers** across 55 files (the 62 api/route files minus `ws.ts`, which is a WebSocket hub handled specially, and minus 7 deprecated alias re-export files that delegate to canonical guarded handlers — see below).
- `app/server/api/v1/ws.ts` — proxy-mode `upgrade` hook rejects the WS handshake (SSE/live decision below).

Codemod mechanics (`scripts/` not kept — idempotent, one-shot):
- Regex matched `defineEventHandler( [async] (params) [: RetType] => {`; ensured `async`, forced the param to `(event)` when the original had none, and **dropped the return-type annotation** (a bare `return` from the guard doesn't type-check against e.g. `Promise<ListResult>`; h3/nitro infers correctly without it). `nuxt build` is green, proving the h3 auto-import of `proxyToBackend`/`backendBaseUrl` from `server/utils` resolves.
- 7 alias files (`me/prefs.*`, `me/tokens/*`, `setup/*`) are `export { default } from '../auth/...'` re-waves — they reuse the already-guarded canonical handlers, so they need no separate guard.
- `app/server/error.ts` temporarily instrumented for diagnosis, then reverted (0 diag strings in final source/build).

Files touched: **55 handler/route files modified + 1 new util = 56 files** under `app/server/**`. No files outside `app/server/**` and `docs/reports/app-backend/` were modified.

## Guard mechanics

`proxyToBackend(event)`:
1. `backendBaseUrl()` trims `process.env.MC_BACKEND_URL`; empty/absent ⇒ return **false**, mock handler continues unchanged (zero overhead when off).
2. Forwards **method, full `event.path` (path+query), raw body bytes**, and every request header except hop-by-hop/body-derived (`host, content-length, connection, keep-alive, transfer-encoding, upgrade*, accept-encoding`).
3. Body: `readRawBody(event,false)` → `Uint8Array` for non-GET/HEAD.
4. Upstream `fetch(base + event.path, { method, headers, body, redirect:'manual' })`.
5. Replays: `statusCode`, response headers (minus `content-length/encoding` — undici re-derives), **all `set-cookie` values via `res.headers.getSetCookie()`** (critical: `mc_at` uses `Path=/` and `mc_rt` uses `Path=/api/v1/auth` — collapsing them breaks the refresh chain), then buffered body `Buffer.from(await res.arrayBuffer())`.
6. Upstream unreachable/timeout ⇒ **502 `UPSTREAM_UNAVAILABLE`** in the shared ErrorEnvelope `{ error: { code, message } }` (verified: `MC_BACKEND_URL=http://127.0.0.1:19999` → body matches server/error.ts shape).

### Cookie / set-cookie handling
Login response replayed **2 set-cookie headers** (`mc_at=eyJ…` and `mc_rt=rs_…`), proving cookie-session auth survives the hop. The browser then round-trips `mc_at` on SSR + client `useRequestFetch` internal calls, which the proxy forwards to the backend — this is what makes `/inbox`, message detail and admin pages authenticate in proxy mode. Backend `mc_at` is a 10-min JWT (observed expiry mid-suite; not a proxy defect).

### Reverse-proxy Origin/Referer rewrite (in `backendProxy.ts`)
The backend's CSRF guard (`backend/src/api/auth.ts`) compares the request `Origin`/`Referer` to the upstream host. A browser hitting the built app on `:3116` sends `Origin: http://127.0.0.1:3116`, so authenticated POST/PATCH/DELETE to the backend on `:18088` returned **403**. The proxy rewrites `Origin`/`Referer` to `MC_BACKEND_URL` (standard first-party reverse-proxy `proxy_set_header` behavior). This is a header-normalization concern, **not** a payload transform — response bodies still pass through byte-identical. Verified: `PATCH /auth/me/preferences` with browser Origin went **403 → 200** after the fix.

## SSE decision

**No SSE exists in this app.** Live updates = `useLiveUpdates.ts` WebSocket hub `GET /api/v1/ws` (crossws), with a documented fallback to polling `GET /api/v1/live/events?since=seq`.

Decision: **in proxy mode the WS hub rejects the upgrade** (`ws.ts` `upgrade` hook returns `new Response(null,{status:426})`), which drives the client's own documented path: two failed WS tries ⇒ `startPolling()` ⇒ the topbar badge flips to **`polling`** (observed). The polling `GET /api/v1/live/events` is a normal GET and is proxied cleanly.

However, **the real backend has no `/live/events` route** (returns `NOT_FOUND` 404, proxied through), so in proxy mode the poll is a no-op and real-time push degrades to **manual refresh / optimistic local updates** (which already cover read/star/archive). Streaming the crossws upgrade through to the backend `/api/v1/ws` is not implemented — crossws doesn't natively proxy an HTTP upgrade and it was out of scope. **Net: realtime falls back to the existing polling path (degraded to no-op because the backend lacks the polling endpoint); list stays correct via REST.** Flagged below as a gap, not fixed (client is `app/app/**`, endpoint is `backend/**`).

## Live verification transcript

Backend boot: `DATA_DIR=app-backend-test.db-dir HTTP_PORT=18088 SMTP_PORT=11031 POP3_PORT=0 npx tsx backend/src/index.ts` → `/healthz` ok. Bootstrap admin via `POST /api/v1/auth/create-admin {e2e@mc.test, e2epw-…}` ⇒ **201**. Seeded **3 messages over SMTP** (2 plain text + 1 multipart with `note.txt` attachment) using the `docs/reports/cli-fix/smtp_seed.mjs` state-machine pattern. Messages were attached to the Inbox system folder via `PATCH /messages/:id/state` (see "inbox semantics" below) so the flat inbox lists them.

Build: `pnpm exec nuxt build` **green** (auto-import of proxy utils resolved). Proxy app: `MC_BACKEND_URL=http://127.0.0.1:18088 PORT=3116 node .output/server/index.mjs`. Playwright via `createRequire('…/harness/package.json').require('playwright')`.

Final run (proxy mode, shots in `docs/reports/app-backend/shots/`, raw log in `e2e-proxy.json`):

| Flow | Result | Evidence |
|---|---|---|
| Cookie login via real email/password form (no quick-fill) | **PASS** | redirect → `/inbox`; 2 set-cookie replayed | `01-login-form.png` |
| Seeded messages listed in inbox (Flat) | **PASS** | 3/3 subjects seen | `04-inbox-flat-seeded.png` |
| Threaded (default) inbox | **known mismatch, documented** | `GET /threads` → `{items}` vs client `ThreadSummary[]` ⇒ "Could not load messages" | `03-threaded-mode-mismatch.png` |
| Message detail: tabs + attachment chip | **PASS (UI)** | Raw/Text/HTML tabs + `Attachments (1)`/`note.txt` render | `05-detail-html-attachment.png` |
| Attachment bytes through proxy | **PASS** | `GET …/attachments/:attId` → 200 `text/plain` `e2e attachment content` | — |
| Search wire passthrough | **PASS** | `/api/v1/search?q=report` → 3/3 | — |
| Search UI rows | **FAIL (client cascade)** | wire 3/3 but rows render gated by client folders-shape crash (bug #2) | `05-search-report.png` |
| Archive+undo toast (UI) | **FAIL (client cascade)** | "Archive failed" toast: `msgs.archive()` crashes in useFolders (bug #2) ⇒ no PATCH issued. **Wire-level archive/undo round-trip through the proxy PASSED via curl** (inbox→archive→inbox, total 3↔1↔3) | `07-archive-failed-toast.png` |
| /settings renders | **PASS** | `h1 "Settings"` | `08-settings.png` |
| /admin/users shows e2e admin | **FAIL (client shape)** | page renders; rows blank — client wants `MockUserRef[]`, backend sends `{items:[…]}` (bug #4); backend list confirmed via curl (`e2e@mc.test` present) | `09-admin-users.png` |
| WS rejected ⇒ polling fallback | **PASS** | topbar badge `polling` (426 upgrade reject) | — |
| **Zero pageerrors** | **PASS** | 0 uncaught exceptions (console has 13 caught-resource/typed errors from the client shape bugs below) | — |

Mock-mode regression (same `.output`, **no** `MC_BACKEND_URL`, `:3117`) — `e2e-mock.json`, **all PASS, 0 pageerrors, 0 console errors**:
- Quick-fill button populates `admin@mailcollect.dev`; login redirects to `/inbox`.
- Threaded inbox renders mock seeds (49 row cells). Detail iframe path exercised.
- Unit tests: `pnpm test` → **24/24 pass**.

Cleanup: all three node servers + the `npx tsx` backend (and its detached child, PID via `netstat`/`Stop-Process`) killed; ports 3116/3117/18088 closed; `app-backend-test.db-dir` **removed**. No `***` redaction artifacts found in `app/server`.

## Bugs found — app/client & backend contract mismatches (listed, NOT fixed: all outside `app/server/**`)

The proxy faithfully passes through whatever the backend returns; these failures are **pre-existing contract divergences** between the mock/`app/app` client and the real backend:

1. **List-endpoint envelope mismatch.** Backend wraps several collections in `{items:[…]}`; the `app/app` client consumes **bare arrays**:
   - `GET /folders` → backend `{items}`, client `useFolders.ts:10` does `folders.value.filter(...)`/`.find(...)` ⇒ `TypeError: … is not a function` / `not iterable`. This single crash cascades into the sidebar labels, `MessageList` folder-name map (`for (… of folders.value)` ⇒ `not iterable`), the search rows, and `archiveId` (⇒ archive toast). **Bug #2 below is this one.**
   - `GET /admin/users` (and groups/rules/webhooks/audit) → backend `{items}`, client `pages/admin/users.vue:13` expects `MockUserRef[]` ⇒ rows blank.
   - `GET /threads` → backend `{items,total}` with rows `{id,subject,messageIds,count,receivedAt}` (no inline `messages[]`); client `useMessages.ts` expects `ThreadSummary[]` with `.messages` ⇒ threaded inbox "Could not load messages".
   - `/messages` and `/search` already match (both `{items,total,nextCursor}`), which is why those wire calls pass.
   → Fix belongs in `app/app/**` (or `backend/**`) to reconcile the envelope; the mock deliberately keeps its current shapes so mock mode stays green.
2. `GET /api/v1/folders/counts` exists on the mock but **not on the backend** (proxied 404 `NOT_FOUND`). Client `useFolders.ts:11` reads it.
3. `GET /api/v1/auth/me/preferences` 404s on the backend (mock-only; backend only has `PATCH`). Client hits it on every authed page load (404s are caught, non-fatal).
4. **Inbox membership semantics.** Mock treats `folder=inbox` as "everything not archived"; the backend requires an explicit `messageFolders` row. SMTP-seeded messages arrive with `folderIds: []`, so `GET /messages?folder=inbox` returns **0** until a message is explicitly added to the Inbox folder (I did this via `PATCH /messages/:id/state` during seeding — that PATCH round-trips correctly through the proxy). Not a proxy bug; a data/semantics difference worth noting for real deployments.
5. **Backend HTML extraction.** A `multipart/mixed` message with a `text/html` part came back with `htmlBody: ""` and the text in `textBody` (tags stripped), so the app's HTML tab shows "No HTML part". Backend MIME parsing — backend-side.
6. **Backend multi-word search.** `GET /search?q="report 2"` (single or %20-encoded) returns 0 on the backend while single-token `q=report` matches; `LIKE`/tokenizer quirk. Search wire passthrough itself works.
7. **Realtime gap (see SSE decision):** backend lacks `/api/v1/live/events`, so the app's polling fallback is a no-op in proxy mode; crossws WS upgrade forwarding through the proxy is not implemented.
