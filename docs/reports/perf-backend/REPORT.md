# MailCollect backend — performance wave (2026-12-19)

Real-stack bench: `docs/reports/perf-backend/bench.mjs` boots the actual backend
in-process via `startBackend()` (`backend/src/index.ts` — Fastify + Drizzle +
node:sqlite migrations + real SMTP listener + WS hub), seeds **2000 messages**
(1 user + admin, 3 folders, content-addressed raw files) through the storage
API, then times HTTP scenarios (keep-alive client), SMTP ingest, WS fan-out.
Iterations=15, warmup=4. Raw JSON per run: `results/bench-before.json`,
`results/bench-after.json`.

Run: `cd backend && npx tsx ../docs/reports/perf-backend/bench.mjs --label <name> [--keep-data]`

## Before / after (paired runs, same host session, medians in ms)

Both rows below ran the SAME code with the trigram prefilter switched off / on
(the "before" run patched the gate to `false`, bench transport identical), so
only code-caused deltas move.

| scenario                                     | before | after   | delta |
|----------------------------------------------|-------:|--------:|-------|
| GET /messages?limit=50 (plain)               |   3.67 |    3.70 |  =    |
| GET /messages?limit=50&query=needle7zq       |  22.32 |    3.23 | **6.9× faster** |
| GET /messages?limit=50&folder=Work           |   4.32 |    4.38 |  =    |
| GET /messages?limit=50&cursor=deep(1950)     |   4.14 |    4.47 |  =    |
| GET /folders/counts                          |   5.36 |    5.45 |  =    |
| SMTP connect → 250 (250 msgs)                | 120.3  |  121.9  |  = (library floor, see below) |
| SMTP DATA → 250 (actual ingest work)         |   5.99 |    5.42 |  ~    |
| SMTP ingest → visible via API                |  21.58 |    4.08 | **5.3× faster** (poll uses query path) |
| WS fan-out 100 × state_changed × 5 clients   |  23.7  |   18.2  |  ~ (noise) |
| WS fan-out 100 × message_ingested × 5 clients|  64.7  |   66.7  |  =    |

Storage-level A/B (`list()` only, same process, same 2003-message DB):

| term (selectivity)              | before | after |
|---------------------------------|-------:|------:|
| `needle7zq` — 50/2003 hits      |  19.6  |  2.35 |  **8.3×** |
| `@external.test` — 2000/2003    |   7.8  |  9.8 (guard skips prefilter; ~2 ms guard-probe tax) |

An earlier baseline pass recorded ~15 ms floors on every HTTP scenario — that
was a **bench-client artifact**: Node's global `fetch` (undici) adds a flat
~14 ms timer penalty per localhost request on this Windows host (probe on a
bare `node:http` server: fetch keep-alive 14.5 ms, `http.Agent` keep-alive
0.47 ms). The bench now uses a keep-alive `http.Agent`; all numbers above use
that transport.

## What was changed (code)

1. **`migrations/sqlite/0004_search_trigram.sql`** — FTS5 *trigram* index
   (`messages_trig`, `tokenize='trigram case_sensitive 0'`, content table =
   `message_search`) over four raw texts, plus `sender_raw`/`recipients_raw`
   columns on `message_search` with backfill and three sync triggers (the
   0002 `sender`/`recipients` columns run through `normalizeWords` —
   punctuation folded to spaces — so they cannot back a substring superset:
   `@gmail.com`-style queries vanish there).
2. **`migrations/pg/0004_search_trigram.sql`** — mirror columns only (pg keeps
   its scan; pg_trgm intentionally not required — extension needs privileges).
3. **`search.provider.ts` `upsertSearchRow`** — writes the two raw columns
   (sender verbatim; to/cc/bcc element texts joined by spaces).
4. **`message.store.ts buildListQuery`** — when `query.length >= 3` and the
   index exists: prefilter `message_search.rowid IN (messages_trig MATCH
   '"<term>"')` pushed **before** the free-text OR group (predicate order
   decides whether SQLite drives from the FTS rowid list: 7.6 ms → 1.1 ms in
   isolation), and the `message_search` LEFT join flips to INNER (every
   message has exactly one search row — `insert()` writes both in one tx, FK
   cascade removes both). Correctness: every `instr(lower(col),lower(t))` hit
   in the OR group means `col` contains `t` case-insensitively, and each leg's
   text is covered by a `messages_trig` column, so the prefilter is a strict
   superset — results are identical, only the access path changes.
   **Selectivity guard:** bounded hit count (`LIMIT cap+1`, cap = max(64,
   max(rowid)/3)); broad terms keep the old scan (prefilter on a 2000/2003-hit
   term measured *slower* — 18.5 ms vs 7.8 ms).
5. Schema mirrors (`schema/sqlite.ts`, `schema/pg.ts`, `schema/types.ts`) got
   the two columns.

No API contract, response shape, auth, rate-limit or security-guard changes.

## Investigated and deliberately NOT changed

- **Prepared statements** — `SqliteDb` already caches per-statement (`db.ts`
  statement Map); drizzle builds the SQL but node:sqlite re-prepares nothing.
- **Hub fan-out JSON** — `api/hub.ts` serializes each event **once per
  broadcast** (single `JSON.stringify`, then per-socket `send`); nothing to
  hoist. 100×5 frames: ~0.19–0.24 ms/frame incl. per-event rule/filter DB
  lookups — acceptable at this corpus size.
- **SMTP ~120 ms connect→250** — smtp-server's built-in early-talker guard:
  `smtp-connection.js` `setTimeout(() => connectionReady(), 100)`. Library
  constant, no option; real ingest work (DATA→250) is ~5 ms.
- **Deep paging / cursor format** — offset-based cursor measured flat vs page
  1 (4.14 vs 4.47 ms at 1950); OFFSET on 2000 rows costs nothing. Keep the
  contract (cursor is opaque base64 offset).
- **Missing B-tree indexes for list plain/folder/counts** — all already serve
  from existing indexes (`messages_received_at_idx (received_at,id)` matches
  the ORDER BY; `message_state`/`message_folders` PKs probe per row in ~1 µs);
  EXPLAIN QUERY PLAN showed no scan on those paths, so no index added.

## Tests / gate

- New `src/storage/__tests__/search-trigram.test.ts` (5 tests): migration
  wiring + index/columns present; provider writes raw mirrors + trigger sync
  across re-index; **oracle equality** — list(query) results identical to the
  prefilter-free instr scan over 12 tricky terms (mid-word substrings,
  punctuation, embedded quotes, spaces, non-ASCII, <3-char fallback, misses);
  hard-delete removal; **upgrade from a 0003-era DB** (backfill + findability
  of `@external` through the rebuilt trigram index).
- Gate: `npx vitest run` **349/349** (344 prior + 5 new),
  `npx tsc --noEmit -p tsconfig.json` clean.

## Files

- `docs/reports/perf-backend/bench.mjs` (new harness)
- `docs/reports/perf-backend/results/bench-{before,after}.json`
- `backend/src/storage/migrations/sqlite/0004_search_trigram.sql` (new)
- `backend/src/storage/migrations/pg/0004_search_trigram.sql` (new)
- `backend/src/storage/message.store.ts`, `search.provider.ts`,
  `schema/sqlite.ts`, `schema/pg.ts`, `schema/types.ts`
- `backend/src/storage/__tests__/search-trigram.test.ts` (new)
