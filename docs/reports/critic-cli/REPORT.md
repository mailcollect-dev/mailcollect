# CLI Module Critic — adversarial live verification of @mailcollect/cli

**SUPERSEDED by run 2 (commit b0cc721 re-verification): see REPORT-run2.md — score 9.0, gate PASS.** This file records the run-1 result (6.5, FAIL) for history.

**Score: 6.5 / 10 — gate ≥ 8.5 → FAIL**
Date: 2026-12-16 · Verifier: fresh critic pass (no repo code edited, no git ops)

## Method
- Real backend booted (`npx tsx backend/src/index.ts`, `DATA_DIR=.critic-cli`, HTTP 18084, SMTP 11029, zero-config bootstrap → `POST /auth/create-admin` wizard → login JWT → admin-scope `mc_` API token).
- 60 messages seeded over SMTP: unicode/CJK/emoji subjects, 1105-char subject, 0/1/2-attachment variants, 3-message wait batch with spaced timestamps.
- Python driver scripts (this dir) spawn `node …/tsx cli/src/main.ts`; every `--json` stdout parsed with `json.loads`; raw bytes compared byte-for-byte against `DATA_DIR/raw/<2hex>/<sha>.eml`.
- 102 recorded checks (results.json): **80 verified pass**, **10 confirmed-bug evidence**, 12 notes/superseded-driver-artifacts.

## Issues (ranked)

### CRITICAL — BUG-B: `folders` and `move` are dead against the real backend
`GET /api/v1/folders` returns `{items:[Folder…]}`; `cli/src/commands.ts` validates `z.array(Folder)` in `listFolders` **and** `resolveFolder`. Result: `folders`, `folders list`, `folders delete`, and the ARCHITECTURE §3 `move` command all die with exit 1 “Server response … violates the shared contract”. Proved server-side is fine (folder create + `PATCH …/state` + `--folder` filter all work via API) — this is purely CLI-side. Why it was missed: **neither the 11 e2e tests nor harness/cli/run.mjs touch folders at all.**

### HIGH — BUG-A: subcommands silently ignore their own flags (parent option shadowing)
commander v14: when parent and child declare the same option, the child’s `cmd.opts()` loses the supplied values (they land in the parent store; `optsWithGlobals()` sees them). Verified broken: `messages list` (ignores `--json --limit --cursor --q --folder -q` → emits TSV at default limit 50 **exit 0**), `messages get --json`, `messages delete --json`, `folders list/create/delete --json`, `tokens list/create/delete --json`. Silent wrong-format output for machine consumers — worst failure class for CI. Top-level aliases (`read`, `delete`, `move`, `search`, `wait`, `watch`, bare parents, `auth status`) unaffected, which masks the bug.

### MED — BUG-C: string-cap validation leaks exit 5 + raw zod dump
`messages --q <301 chars>` → exit 5, stderr contains a raw ZodError JSON array (twice deterministic). `search <301>` → exit 1 server VALIDATION passthrough. Contract wants usage=2. Numbers are client-validated (`numOpt`); string caps are not.

### LOW — SIGINT exit-130 only proven under single-process launch
`node --import tsx`: `wait` → exit 130 + “wait: interrupted”, `watch` → exit 130 clean. Via the shipped `npx tsx` shebang wrapper, synthetic CTRL_BREAK kills the wrapper first (0xC000013A). Real-console Ctrl-C likely fine, not headlessly reproducible; documented.

### LOW — backend observations (not CLI-owned)
`tokens create` accepts past `expiresAt` (use then exits 4, acceptable). Admin-token minting is gated on user **role**, not token scope — by design; verified pleb users get FORBIDDEN (exit 1).

## Verified pass highlights (80 checks, see final_report.json)
- Pagination: cursor walk covered all 60 ids in exactly 3 pages, unique, final `nextCursor:null`; human rows + stderr status line; `-q` suppresses.
- raw/export byte-exact vs FileStore (plain, attachment, unicode); `-o`/`--output`/stdout forms; 0-attachment export; `raw/xx/sha.eml` layout.
- wait: backlog-first 0.7s exit 0; mid-wait arrival at 3.6s exit 0 correct id; timeout exit 3 + `{"timedOut":true}`; `--timeout 0` backlog-only; filters.
- watch: primes backlog silently, streams only new ids in arrival order, single-process SIGINT exit 130.
- Exit contract: 0/1/2/3/4 all correct — nonexistent id→1+NOT_FOUND, `--limit 0/-1/10000/abc`→2, unknown cmd/flag→2, missing arg→2, no server config→2, empty/garbage base-url→2, network-down→4, blackhole port → 15.6s fetch timeout → 4.
- Auth: `mc_` via env and `--token`; bogus/revoked/expired → 4 + AUTH_INVALID; anonymous zero-config fallback; pleb RBAC; plaintext shown once, prefix-only in lists; **no token in backend log, CLI output, or artifacts**.
- Code spot-read: no hardcoded localhost (env-driven + `normalizeBaseUrl`), `AbortSignal.timeout(15s)` present, `exitOverride` applied recursively, single `parseAsync().catch` funnel, no fire-and-forget promises; no redaction residue on disk.

## Fix suggestions (for the builder)
1. BUG-B: validate `z.object({items: z.array(Folder)})` (or put a shared `FolderList` contract in `shared/` and use it on both sides); add folders/move e2e + harness checks **against the real backend**.
2. BUG-A: use `cmd.optsWithGlobals()` in every subcommand action, or stop redeclaring options on children (attach once to the parent) — plus a test asserting `messages list --json` emits JSON.
3. BUG-C: wrap `ListQuery.parse` client-side into `CliError(EXIT.USAGE, …)`.

## Artifacts
driver_lib.py, s1_bootstrap.py, s2_seed.py, s2b_seed_topup.py, s3_commands.py (aborted where it found BUG-A), s3b_matrix.py, s4_wait_watch.py, s4b_retry.py, s5_auth.py, s5b_expiry.py, s6_exitcodes.py, s6b_privs.py, s7_netdown.py, s8_aggregate.py, probe_commander.mjs, results.json (102 checks), final_report.json, backend.log, export-*.eml. `.critic-cli/` test data dir deleted after the run.
