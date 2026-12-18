# Code-organization pass — shared/ · cli/ · harness/

Date: 2026-12-18 · Scope: shared, cli, harness only (backend/app untouched — findings flagged as follow-ups).
Baseline before changes: cli 33/33, harness mock overall pass (api 43/43). shared had **no tests**.

## Gate result (after the pass)

| suite | command | result |
|---|---|---|
| shared | `cd shared && npx vitest run` | **11/11 pass** (new smoke suite; package previously untested) + `tsc --noEmit` clean |
| cli | `cd cli && npx vitest run --reporter=basic` | **33/33 pass** + `tsc --noEmit` clean |
| harness | `node harness/run-all.mjs --mode mock` | **overall pass** — api **43/43**, cli 6/6, web skipped |

## 1. Duplicated logic → extracted

Implemented (safe subset):

| duplication | where | resolution |
|---|---|---|
| error-code → HTTP status table (11 entries) | `harness/api/stub.mjs` (`STATUS`) and `app/shared/types.ts` (`ERROR_HTTP_STATUS`; stub header already flagged the extraction) | canonical `ERROR_HTTP_STATUS` in **shared** (all 12 `ERROR_CODES`, `UNSUPPORTED_MEDIA_TYPE: 415` added — no implementation emitted it before); harness stub now imports it |
| `AUTH_*` exit-4 code trio | `cli/src/exit.ts` re-spelled the literals | `AUTH_ERROR_CODES` in shared; cli builds the Set from it |
| 300-char query cap spelled twice | `shared` `ListQuery.query.max(300)` + `cli` `MAX_QUERY_CHARS = 300` | `MAX_QUERY_CHARS` exported from shared, used by both |
| token scope union `'user' | 'admin'` | shared inline + cli string-compare in `tokens create` | shared `TokenScope` enum; cli validates via `TokenScope.safeParse` (message/exit unchanged) |
| folders `{items:[Folder & count]}` envelope knowledge | cli `client.ts` redefined `FolderItem`/`FolderListEnvelope` | shared `FolderWithCount` + `FolderListResponse`; cli `FolderItem` is now a re-export (test imports unaffected) |
| `arg()` flag parser × 6 | run-all, api/run, api/live-run, api/live-server, cli/run, web/run | `harness/lib/args.mjs` (`makeArg`, `flag`) |
| `runNode()` × 2 | run-all, api/live-run | `harness/lib/spawn.mjs` |
| stub spawn + `STUB_LISTENING` handshake × 2 | run-all, harness/cli/run | `harness/lib/stub.mjs` (`spawnStub({readiness})`, `waitForHealthz`) |
| zod-issues → envelope-details mapping × 10 | inline in `harness/api/stub.mjs` | `issuesOf()` in `harness/api/stub-store.mjs` |
| filters/run response hand-rolled field asserts | `harness/api/run.mjs` | now validates against shared `FiltersRunResult` |

Remaining, **not** safe to extract here (needs owner):
- `backend/src/api/errors.ts` + `validate.ts` sprinkle per-route statuses instead of using a table — centralizing on shared's `ERROR_HTTP_STATUS` is a backend-owner call.
- `cli/src/__tests__/fixtures/live-shape-stub.mjs` re-implements `fail`/`parseListQuery`/`applyList` like the harness stub **on purpose** (it mirrors the real backend's envelope shapes and `{messageId,state}` PATCH). Merging the two stubs would change what the cli regression suite pins — leave to the cli owner.
- `waitForHealthz` polling loops also exist inside `live-run.mjs` (40×150ms, different budget) and the cli vitest test bootstraps; unifying further touches cli tests — skipped.

## 2. Dead / unused exports (grep-verified repo-wide, node_modules/dist/docs excluded)

Removed:
- `harness/fixtures/perf.mjs`: `perfNewestAt` (definition was the only occurrence) + its now-unused `CLOCK_MS` import.
- `harness/fixtures/index.mjs` barrel: `SEED`, `CLOCK_ISO`, `rng`, `at`, `pick`, `PNG_1X1`, `CSV_BYTES`, `PDF_BYTES` re-exports — no code imported them through the barrel (the values remain exported from their source modules for direct import).

Verified unused but **kept** (contract policy: shared changes go via integrator):
- `shared` `UnmatchedMessagesView` — zero code references anywhere; backend serves GET `/admin/rules/unmatched` with an inline shape and `app/app/pages/admin/rules.vue` inlines `{count, shown}`. Wire or delete — owner call.

cli: no dead exports found (`clientFor`, `normalizeBaseUrl`, `Query`, `FolderItem`, `Client.parseWith`, output helpers all referenced). shared: every other export has backend/app/harness/cli references.

## 3. Files over ~400 lines

- `cli/src/commands.ts` (480) → **split** into `cli/src/commands/` : `common.ts` (opts/clientFor/numOpt/strOpt/withFilterOptions/listQuery/parseListQuery/firstMatch/resolveFolder, 106), `messages.ts` (109), `actions.ts` (102), `wait.ts` (59), `folders.ts` (53), `tokens.ts` (68), `auth.ts` (19), `index.ts` barrel. Pure moves; registration order in `cli.ts` unchanged.
- `harness/api/stub.mjs` (475) → **split**: route table stays (337), state + request helpers moved verbatim to `harness/api/stub-store.mjs` (144).
- `harness/api/run.mjs` (432 after helper extraction) → **deliberately not split**: the 43 checks share one sequential mutable chain (`list → seededDetailId/deletedId → folderId/filterId/ruleId`); any file split would require threading state = logic edit, not a pure move. Follow-up: factor the perf block (self-contained, ~35 lines) behind a module boundary if it grows.
- `shared/src/index.ts` 330 → 373 lines (additions here). Still under the bar; if it passes 400, split by domain (errors / messages / admin) with an index barrel.

## 4. cli error-handling / exit-code consistency notes (no behavior changed)

- Two exit paths coexist: the central funnel in `main.ts` (throw `CliError`/`ApiError` → mapped) vs. direct `process.exit(EXIT.SIGINT)` / `process.exitCode = EXIT.WAIT_TIMEOUT` inside `wait`/`watch`. Deliberate (signal semantics), but the in-command exits bypass the funnel's `mailcollect: <msg>` stderr formatting.
- `resolveFolder` synthesizes a client-side `ApiError('NOT_FOUND', …, 404)` purely to reuse the ApiError→exit-1 mapping. Works, but blurs "ApiError = server envelope". A dedicated CliError(EXIT.API) would be cleaner — behavior-visible (message text) if changed, so left alone.
- Validation posture is documented but mixed: numeric/`--q` caps validated client-side (exit 2); `search <term>` and `--expires` are passthrough (server VALIDATION → exit 1). Pinned by the BUG-C regression tests for `--q` only.
- `tokens create --scopes` previously re-spelled the enum; now shares shared `TokenScope`. Full `ApiTokenCreateRequest.safeParse` deliberately NOT used: it would move invalid `--expires` from exit 1 to exit 2 (behavior change).

## 5. TS type duplication vs shared contracts

- cli `FolderItem`/`FolderListEnvelope` vs the backend folder envelope — resolved (shared `FolderWithCount`/`FolderListResponse`).
- cli `Opts` and `Query` are wire/CLI-shaped bags, not contract copies — fine as-is.
- (out of scope) `app/shared/types.ts` keeps its own `ERROR_HTTP_STATUS` (11 entries, byte-identical to shared's except the added 415) and inline `WebhookView`-adjacent types; `rules.vue` inlines `UnmatchedMessagesView`'s shape. Owner follow-ups below.

## Needs owner follow-up

1. **app**: drop `app/shared/types.ts#ERROR_HTTP_STATUS`, import shared's (values verified identical for the 11 codes).
2. **backend**: consider centralizing per-route status literals onto shared `ERROR_HTTP_STATUS` (backend/src/api/errors.ts, validate.ts).
3. **integrator**: decide on `UnmatchedMessagesView` (wire into backend route + app rules page, or delete — currently zero references).
4. **app**: folder endpoints/mocks can import `FolderListResponse`/`FolderWithCount` from shared.
5. **shared**: add `vitest` to devDependencies + lockfile bump so `pnpm -r test` is hermetic (deliberately skipped: lockfile churn while other agents edit backend/app). `npx vitest run` from `shared/` works today via the workspace root install.
6. **harness owner**: `api/run.mjs` (432) split requires state-chain redesign; `--mode live` path (live-server.mjs imports backend internals directly) was not exercised by this pass — worth a live run before the next release.

## Files touched

shared: `src/index.ts` (additive exports), `package.json` (test script), `test/contracts.smoke.test.ts` (new).
cli: `src/cli.ts` (import path), `src/client.ts` (shared folder contracts), `src/exit.ts` (shared AUTH_ERROR_CODES), `src/commands.ts` (deleted), `src/commands/{index,common,messages,folders,wait,actions,auth,tokens}.ts` (new split).
harness: `lib/args.mjs`, `lib/spawn.mjs`, `lib/stub.mjs` (new), `run-all.mjs`, `api/run.mjs`, `api/stub.mjs`, `api/stub-store.mjs` (new), `api/live-run.mjs`, `api/live-server.mjs`, `web/run.mjs`, `cli/run.mjs`, `fixtures/index.mjs`, `fixtures/perf.mjs`.
