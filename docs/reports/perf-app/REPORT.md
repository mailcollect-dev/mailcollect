# Perf pass — Nuxt app (`app/`)

Scope: mock mode prod build served by `node .output/server/index.mjs` on
127.0.0.1:3131 (no MC_BACKEND_URL). Measured with Playwright (harness
`playwright@1.x` via createRequire), fresh context per run, 4 runs.
Page: `/inbox` (anonymous mock identity, threading ON by default —
seed has 18 inbox messages for the anonymous view / 47 rendered rows
across thread+flat rows; the deterministic seed is what "≈30 messages"
means here: 47 thread rows, 100 total seeded messages).

## Baseline (before changes)

Build: `pnpm exec nuxt build` — client bundle 988.75 kB total / 293.83 kB gzip
(43 JS chunks totalling 820.3 kB raw / 266.7 kB gzip + CSS + payload/fonts).

Largest 5 per-chunk JS (raw / gzip, from `.output/public/_nuxt`):

| chunk | raw | gzip | role |
|---|---|---|---|
| `_F7gaxAe.js` | 381.9 kB | 129.8 kB | entry (vue+nuxt+@nuxt/ui runtime) |
| `XDqFNN8X.js` | 94.3 kB | 26.9 kB | shared UI/vendor chunk |
| `fnWfVjwZ.js` | 71.9 kB | 16.6 kB | island/chunk preloaded by /inbox |
| `x-2EN_aV.js` | 40.9 kB | 11.2 kB | UI component chunk |
| `Du2lucN0.js` | 32.7 kB | 9.2 kB | UI component chunk |

Per `/inbox` load (median of 4 runs):

| metric | value |
|---|---|
| total network requests | **34** (1 doc + 1 CSS + ~25 JS chunks + 5 API + 2 `/api/_nuxt_icon` JSON + misc) |
| `/api/v1/*` requests | **5**: setup-status, threads, messages, folders, folders/counts |
| `modulepreload` links emitted by SSR | 24 |
| rough TTI (goto-commit → rows rendered) | **767–986 ms, median ≈ 778 ms** |
| TTFB | 17–30 ms |
| DOMContentLoaded | 91–117 ms |
| total transfer over the wire (localhost, **uncompressed** — node server does not compress) | 785 kB |

Waterfall / storm observations (code read-through):

1. `useFolders.refresh()` fetches `/folders` **then** `/counts` sequentially —
   one needless RTT per refresh, and refresh is fired by the layout, a 10 s
   timer, live `rule_changed` events and every mutating action. Concurrent
   refreshes are NOT deduped (refetch storm).
2. `useMessages.load()` has no in-flight dedupe and no stale-response guard:
   the folder/q/threading watchers + live events + refresh button can overlap,
   and a superseded (e.g. abandoned search) request still lands and can
   overwrite newer state. No AbortController anywhere; `apiFetch` cannot abort.
3. Nitro serves static `_nuxt/*` **uncompressed** (transferSize 785 kB vs
   293.83 kB gzip per build report).
4. Route prefetch check: SSR emits 24 `modulepreload`s — all belong to the
   inbox/layout/topbar graph; admin/settings/messages chunks are NOT eagerly
   loaded (confirmed by request capture). Nuxt link-prefetch defaults are fine;
   no heavy-route eager loading found in `.output`.
5. List virtualization: client list limits are hard-capped (threads limit 100,
   messages limit 200, `nextCursor` never consumed → no "load more" path).
   A 1000-row render is unreachable in this app → virtualization skipped
   (measured baseline renders 47 rows with ~0 measurable list cost).
6. Search debounce already ≥250 ms (300 ms in `AppTopbar.vue`) — kept.
7. Mock payloads: every `MessageSummary` field (incl. `count` on folder rows,
   `counts`/`totals`) is backend-contract-mandated and consumed or wire-parity
   required; no redundant payload trim is contract-safe. Skipped, documented.

## Changes implemented (well-founded only)

1. `app/composables/useFolders.ts` — `refresh()` now fetches `/folders` and
   `/folders/counts` **in parallel** (was a sequential waterfall) and
   coalesces concurrent refreshes into one in-flight chain with at most one
   trailing re-run (kills the 10 s-timer + live-event + post-action storm
   without stale reads after mutations).
2. `app/composables/useMessages.ts` — module-level load lifecycle:
   sequence guard (superseded responses can never overwrite newer state),
   same-view in-flight dedupe with one trailing re-run, and **AbortController
   supersede** on view change: abandoned search queries die immediately
   instead of racing the new query. All three fetch branches pass the signal.
3. `app/composables/useApi.ts` — `apiFetch` accepts `signal` (ofetch
   passthrough); used by the above.
4. `app/pages/inbox.vue` — live transport starts before (not awaited after)
   the initial list fetch so the WS handshake overlaps it.
5. `app/nuxt.config.ts` — `nitro.compressPublicAssets: true`: node server
   negotiates brotli/gzip for `_nuxt/*` (Content-Encoding: br verified; the
   routeRules security headers are untouched and still present).
6. Search debounce: already 300 ms in `AppTopbar.vue` (≥250 ms required) —
   kept as-is; browser check shows one search request per 4-key burst.
7. Skipped (documented in Baseline §4–7): virtualization (list is hard-capped
   at 100 threads/200 msgs, no load-more path — 1000-row render unreachable),
   mock payload trims (every field is backend-envelope-mandated), heavy-route
   eager loading (none found), middleware SSR waterfall kept sequential
   (prefs fetch is identity-dependent via the silent-refresh path;
   parallelizing risks wrong-prefs on expired-token deep links).

## Before / after (same method, same machine session)

Warm localhost (`node .output/server/index.mjs`, 127.0.0.1):

| metric | before | after (compression ON) |
|---|---|---|
| total requests / inbox load | 34 | 34 (unchanged; API still 5) |
| API request waterfall depth | 2 (folders→counts serial) | 1 (folders∥counts) |
| rough TTI, warm runs median | ~778 ms* | ~939 ms* (machine drifted; direct A/B below) |
| transfer on the wire | 785 kB raw | **229.7 kB (−71%)**, brotli-negotiated |
| largest JS chunk (raw/gz) | `_F7gaxAe.js` 381.9/129.8 kB | `DSUQrX0p.js` 382.0/129.8 kB (+0.6 kB total bundle) |
| modulepreload links on /inbox | 24 | 24 (no heavy routes eager) |

*Baseline TTI was measured earlier in the session when the machine was
quieter; an A/B build **without** compression in the same later session
measured 928–990 ms warm vs 923–954 ms **with** compression → brotli decode
is free on localhost. The decisive comparison is a realistic link
(CDP throttle 50 ms RTT / 1.5 Mbps down):

| network-conditioned TTI (50 ms, 1.5 Mbps) | before (no compression) | after (brotli) |
|---|---|---|
| /inbox first paint of rows | **5519 ms** | **2527 ms (−54%)** |

Refetch/abort behaviour (unit-tested in `test/load-lifecycle.test.ts`, 4 new
tests): 3 concurrent same-view loads → 2 GETs (1 + trailing) instead of 3
racing; superseded search request aborted (`signal.aborted === true`),
only the latest result lands; 3 concurrent folder refreshes → 2 endpoint
pairs in parallel, never a sequential storm. Browser burst "ping" → exactly
1 search request (debounce intact), results render, clear restores list,
0 console errors, live badge 'live' (WS still functional with mocks).

Gate: `vitest run` **35/35** (31 pre-existing + 4 new lifecycle tests, none
weakened), `pnpm run typecheck` clean, prod build boots and serves /inbox
200 with `x-content-type-options: nosniff`, `x-frame-options: DENY`,
`referrer-policy: no-referrer` intact. Servers started on :3131 were killed.

