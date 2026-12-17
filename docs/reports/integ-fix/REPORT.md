# integ-fix — app↔real-backend contract parity wave

Date: 2026-12-17 · Owner: integrator subagent (mailcollect profile)
Predecessor: `docs/reports/app-backend/NOTES.md` (proxy mode landed; 7 gaps open).
Contract authority: `ARCHITECTURE.md` §3/§9 + `PROJECT_NOTES.md`.

## Verdicts (9 items)

| # | Item | Verdict | One-liner |
|---|------|---------|-----------|
| 1 | `{items}` envelope | **FIXED** | `asItems()` added in `useApi.ts` (bare array OR `{items}`); `useFolders`, `useMessages`, threads reader, `/admin/users`, tokens pages all read through it. No `useAdmin.ts` exists — page-level readers fixed instead. |
| 2 | Mock handlers → contract shapes | **FIXED** | Audited all 62 mock handlers: `folders` → `{items:[Folder&{count}]}`, `folders/counts` → `{counts,totals}` keyed by folder **id**, `threads` → `{items:[{id,subject,messageIds,count,receivedAt}],total}`, `admin/users|rules|groups|webhooks|audit-log`, `auth/tokens`, `filters`, `webhooks/:id/deliveries` → `{items}`. `admin/settings` stays a bare object (matches backend — not a list). Web suite green on flipped mocks. |
| 3 | `GET /folders/counts` | **FIXED** | `folderCountsDetailed()` (visibility-scoped SQL, one query, Archive-adjusted for Inbox) + route. Live: `200 {"counts":{"fld_…":3},"totals":{…}}` (was 404). |
| 4 | `GET+PATCH /auth/me/preferences` | **FIXED** | Composed on the existing settings kv (`prefsKey = user.prefs.<userId>`); GET `{preferences:null|record}`, PATCH merge-return. Client `usePrefs` tolerates `{preferences}` + bare. Live dark-mode persists across reload + fresh browser context. |
| 5 | `GET /live/events?since=` | **FIXED** | `backend/src/api/live.ts`: in-process ring (500) fed from the same `InProcessEventBus` the WsHub subscribes to; `{events:[{seq,event}],nextSeq}` exactly as `useLiveUpdates` expects; query-time visibility filter; v1 process-local semantics in header comment. Live: `n=6 nextSeq=6`. |
| 6 | Inbox membership at ingest | **FIXED** | `message.store.insert()` grants system-Inbox membership for every identity's Inbox (ON CONFLICT DO NOTHING); `ensureSystemFolders()` backfills for identities created after captures; `folder=inbox` view now excludes archived (Gmail/IMAP parity); `Starred` membership syncs with the flag. Live: 3/3 SMTP-seeded in flat inbox with zero PATCHes; archive+undo round-trip green. |
| 7 | Multi-word search 0 hits | **FIXED** | Root cause: `buildFtsMatch()` joined tokens with **lowercase `and`** — FTS5 parsed it as a search term. Now: whitespace tokens (quoted runs stay one phrase token), per-token `"tok"*` quoting, join with **uppercase AND**; `buildTsQuery` mirrored; special chars (`-2`, `(draft)`) safe inside quotes. Live: `q=report 2` → 2 rows (subject `integfix quarterly report 2 (draft)`). |
| 8 | `textBody` = html when only html exists | **FIXED** | `mimeBodies()` re-decodes stored raw MIME: `textBody` trusted only when the raw carries a real `Content-Type: text/plain` part (mailparser synthesizes `.text` from HTML otherwise); html-only → `textBody: null`, html → `htmlBody`. Live multipart: text tab shows plain part, html iframe renders, attachment 200. |
| 9 | Wrong client path `/api/v1/messages/threads` | **DECIDED-AGAINST** | Premise false in this copy: `grep -r "messages/threads"` = 0 hits repo-wide; the client already fetches `/api/v1/threads` (`useMessages.ts:33`). No change made. |

## Extras found in the live flow (fixed beyond the 9)

- **`GET /auth/me` shape divergence**: mock `{user}` vs backend bare user object (`anonymous: true` for the anonymous identity). `useSession.load()` now unwraps both and maps anonymous → not-signed-in (was silently running the whole live e2e as anonymous → `/admin/users` bounced to /login).
- **Prefs cache never refetched after SPA login**: `prefs-loaded` serialized true from the anonymous `/login` SSR fetch → stored theme never applied post-login. `useSession.login/logout/refresh` now invalidate it (`invalidatePrefs`).
- **Theme clobbered on hard reload**: `@nuxtjs/color-mode` re-syncs from localStorage at app mount, overwriting the middleware-time write. `usePrefs.load()` re-applies on `app:mounted` (hookOnce). Verified: login → dark; hard reload #1 → dark; #2 → dark (`scripts/debug_selfheal.mjs`). Residual cosmetic edge: a context whose localStorage predates a *raw-fetch* theme change renders light for exactly that one reload, then self-heals (localStorage now carries the stored theme).
- **`GET /search` has no `folder` param** on the backend (zod strips the client's — harmless; noted, not changed).

## Test counts

| Gate | Before | After |
|------|--------|-------|
| backend `npx tsc --noEmit` | clean | **clean** |
| backend `npx vitest run` | 297 (22 files) | **331 passed, 24 files** (new: `storage/__tests__/search-text.test.ts` ×10, `api/__tests__/parity.test.ts` ×22; `storage/test-suite.ts` inbox assertions updated to new Inbox-excludes-Archive semantics) |
| app `pnpm test` | 24 | **24** |
| app `pnpm exec nuxt build` | green | **green** (27.9 s final) |
| harness `--mode mock` (api+cli) | 43+6 pass | **43+6 pass** (`docs/reports/2026-12-17T16-47-59Z/`) |
| harness `--mode web` vs flipped mock :3117 | 12 pass | **12 pass** (`docs/reports/2026-12-17T16-53-22Z/web.json`) |

## Live parity matrix (built app :3116 + MC_BACKEND_URL → real backend :18088/SMTP :11031, zero-config, fresh DATA_DIR)

Script: `docs/reports/integ-fix/scripts/e2e_live_parity.mjs` · **14/14 PASS, 0 pageerrors** · shots in `docs/reports/integ-fix/shots/`

| Flow | Result | Evidence detail |
|------|--------|-----------------|
| create-admin (backend API) | PASS | 201 |
| cookie login form → inbox | PASS | landed `/inbox` (`01-login-form.png`) |
| THREADED view renders (was FAIL) | PASS | rows=2, err=false (`02-threaded-view.png`) |
| In-Reply-To chain grouped | PASS | count-badge=1 |
| flat inbox 3/3 SMTP subjects | PASS | `03-inbox-flat-3of3.png` |
| sidebar unread counts (was 404) | PASS | badge=3, wire `counts={"fld_mxrstfl30000960363e":3}` (`04-sidebar-counts.png`) |
| multipart detail textBody/html/att | PASS | text tab + html iframe + att chip (`05-detail-text-html-attachment.png`) |
| attachment bytes via proxy | PASS | 200 `attachment-bytes-77` |
| archive + undo | PASS | restore toast (`06-*.png`) |
| multi-word search | PASS | ui 2/2, wire `q=report 2` → 2 (`07-search-multiword.png`) |
| /admin/users rows | PASS | `e2e@mc.test` card (`08-admin-users.png`) |
| dark-mode persists across reload | PASS | fresh ctx `cls=dark`, wire `{theme:"dark"}` (`09-*.png`) |
| GET /live/events ring | PASS | 200 n=6 nextSeq=6 |
| 0 pageerrors | PASS | |

Backend wire evidence for the previously-missing routes (same run): `GET /api/v1/folders/counts` 200; `GET+PATCH /api/v1/auth/me/preferences` 200/200; `GET /api/v1/live/events?since=0` 200 `{events,nextSeq}` (probe: `scripts/wire_probe.mjs`).

## Notes for next wave

- `/live/events` ring is **v1 process-local** (restart resets seq; multi-process would need a shared journal) — documented in `backend/src/api/live.ts` header.
- `POST /filters/run` payload diverges (client/mock `{applied}` vs backend `{messagesProcessed,…}`) — not in the 9, not exercised by harness UI flows; fix in a follow-up wave.
- `/api/v1/admin/dev/fresh` is mock-only (no backend counterpart); it 502s through the proxy — mock-dev affordance only, web suite does not depend on it.
- WS `/live` remains app-local in proxy mode (upgrade rejected by design, per app-backend NOTES); polling `live/events` covers freshness.
- Seeds/teardown: e2e DATA_DIR under `cache/scratch/integfix-data` removed; all :18088/:11031/:3116/:3117 listeners confirmed dead.

## Files touched (this wave)

Backend: `storage/search-text.ts`, `storage/message.store.ts`, `storage/folder.store.ts`, `storage/test-suite.ts`, `api/app.ts`, `api/live.ts` (new), `api/routes/folders.ts`, `api/routes/auth.ts`, `api/routes/messages.ts`, new tests `storage/__tests__/search-text.test.ts`, `api/__tests__/parity.test.ts`.
App client: `composables/useApi.ts` (`asItems`), `useFolders.ts`, `useMessages.ts` (threads envelope + id-resolution), `usePrefs.ts` (wire tolerance, applyTheme post-mount), `useSession.ts` (me unwrap + prefs invalidation), `app/shared/types.ts` (`FolderUnreadCounts.totals?`).
App mocks: `server/api/v1/threads/index.get.ts`, `folders/index.get.ts`, `folders/counts.get.ts`, `auth/me/preferences.get.ts` (+`../../../../utils` import fix).
Scripts/evidence: `docs/reports/integ-fix/scripts/{e2e_live_parity,wire_probe,debug_colormode,debug_colormode2,debug_selfheal}.mjs`, `shots/`.
