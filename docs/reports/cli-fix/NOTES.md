# CLI fix round — BUG-A / BUG-B / BUG-C (+ one live-found extra)

Date: 2026-12-16 · Scope: `cli/**` only · Gates: `tsc --noEmit` clean · `vitest` 33/33 · live check 12/12 PASS (all outputs shown during the run).

## BUG-B (CRITICAL) — folders/move dead vs the real backend
- `client.ts` gained `Client.listFolders()` + `FolderItem` (Folder + optional `count`):
  validates the REAL `{items:[Folder…]}` envelope (`backend/src/api/routes/folders.ts`)
  first, tolerates the legacy bare array (the harness stub's shape), and still fails
  exit 1 on anything else — no validator loosening.
- `commands.ts`: `folders`, `folders list`, `folders delete` and `move` (`resolveFolder`)
  all go through `listFolders()`.

## BUG-A (HIGH) — commander v14 parent/child option shadowing
- Confirmed with the critic's `probe_commander.mjs`: for `messages list --json --limit 5`,
  the child's `cmd.opts()` returned only `{limit:'50'}` (the child default!) while
  `optsWithGlobals()` returned the real values.
- Every action in `commands.ts` now reads `cmd.optsWithGlobals()` (uniform; `clientFor`
  already did). Tests assert `--json` parses + `--limit/--cursor/--q/-q` take effect on
  subcommands (`messages list/get/delete`, `folders list/create/delete`,
  `tokens list/create/delete`, `auth status`, aliases).

## BUG-C (MED) — ZodError dump (exit 5) on over-long args
- `strOpt` (mirrors `numOpt`) caps `--q` at the shared `ListQuery.query` limit (300):
  exit 2, `--q expects at most 300 characters, got 301`. Applied in `listQuery()`, so it
  covers `messages`, `messages list`, `wait`, `watch`.
- `ListQuery.parse` client gate replaced by `safeParse` → `CliError(USAGE)` with the first
  issue path/message — a raw zod array can no longer reach the exit-5 funnel.
- Server-side rejections stay passthrough by design (`search <301>` → exit 1 + VALIDATION
  envelope; tested both ways).

## Extra (live-found, was NOT in the critic report)
- Real backend `PATCH /messages/:id/state` returns `{messageId, state}` — **not**
  `MessageDetail`. The old `move` parsed the PATCH body as `MessageDetail` and died exit 1
  against the real backend (harness stub returns MessageDetail — fixture lie, same class
  as BUG-B). `move` now PATCHes then re-reads `GET /messages/:id` (contract-validated), so
  `--json` is the updated `MessageDetail` on every server. The cli fixture stub mirrors the
  real `{messageId, state}` shape; a raw-API read (bypassing the CLI) verifies the move
  landed server-side.

## Test strategy (no harness files touched — not cli-owned)
- `cli/src/__tests__/fixtures/live-shape-stub.mjs`: backend-shaped fixture
  (`{items}` folders + tokens envelopes, `{ok:true}` deletes, 422 VALIDATION,
  `{messageId,state}` PATCH).
- `cli/src/__tests__/cli.live-shape.test.ts` (17 tests): envelope folders/move, full
  subcommand flag matrix, long-arg exit-2 vs server-passthrough exit-1.
- `cli/src/__tests__/cli.e2e.test.ts` (+5): legacy bare-array tolerance on the harness
  stub, `messages list --json`, folders create/delete, move→server-state.
- Live driver: `docs/reports/cli-fix/smtp_seed.mjs` (5 msgs over SMTP) and
  `docs/reports/cli-fix/live_check.mjs` (12 checks vs real backend, DATA_DIR=.cli-fix
  HTTP 18087 SMTP 11031, anonymous zero-config) — ALL PASS; `.cli-fix/` deleted, backend killed.

## LOW — SIGINT semantics (note only, per brief)
- Exit 130 + `wait: interrupted` is proven for the single-process launch
  (`node --import tsx cli/src/main.ts`), which is exactly what the test suites and the
  live driver use. Via the shipped `#!/usr/bin/env -S npx tsx` bin shebang on Windows,
  console CTRL_BREAK_EVENT kills the npx wrapper first (0xC000013A); real-console Ctrl-C
  reaches the child as SIGINT, but this is not headlessly reproducible — unchanged
  behavior, left as-is, wrapper-dependent.
