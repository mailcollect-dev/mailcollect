# CLI Module Critic — RUN 2 re-verification after fix commit b0cc721

**Score: 9.0 / 10 — gate ≥ 8.5 → PASS** (run 1: 6.5 FAIL, kept in `final_report_run1.json` / `results-run1.json`)
Date: 2026-12-16 · Fresh real backend again (never the stub): 87 recorded checks in run 2, **83 verified pass**, 0 open failures (4 classified driver-artifacts/observations).

## Issue scoreboard

| ID | Rank | Run 1 | Run 2 status |
|----|------|-------|--------------|
| BUG-B folders/move envelope mismatch | CRITICAL | open | **RESOLVED — verified** |
| BUG-A subcommand flag shadowing | HIGH | open | **RESOLVED — verified** |
| BUG-C `--q>300` exit-5 ZodError dump | MED | open | **RESOLVED — verified** |
| move PATCH `{messageId,state}` bonus bug | — | (nearly missed) | **RESOLVED — verified** (`move --json` now re-reads contract-validated MessageDetail) |
| SIG-wrap: exit 130 only single-process; `npx tsx` wrapper → 0xC000013A | LOW | open | **OPEN** (environmental; reconfirmed both modes) |
| Minor semantics (parent-flag inheritance into children; past `expiresAt` accepted at mint; watch 200-msg poll window) | LOW | — | **OPEN, non-blocking** |

## What was re-verified

1. **Folders/move battery (fresh backend):** `folders` bare/list json+human, create returns `FolderItem` (with `count`), duplicate create idempotent-clean, move case-insensitive → server-side `folderIds` verified, `move --json` updated MessageDetail (re-read path), idempotent move, move-to-Archive server-allowed, unknown folder/message → clean exit 1 envelopes, `folders delete --json` + gone server-side, Inbox delete → exit 1 `FORBIDDEN: system folders cannot be deleted`, folder survives.
2. **--json/flag matrix on EVERY subcommand:** all 15+ subcommand paths emit valid single-line JSON when `--json` requested; `messages list --cursor` actually advances; child `-q`/`--limit`/filters honored in human mode; token create/delete JSON + server-side revocation re-checked.
3. **Long args:** `--q` 301 → clean `--q expects at most 300 characters, got 301` **exit 2** on `messages`, `messages list` (child!) and `wait`; `search <301>` clean exit 1 passthrough; huge/unicode subject filters unaffected.
4. **No regressions:** pagination walk (58/3 pages/unique/null cursor), raw+export byte-exact vs FileStore, wait backlog 0.49s / race 3.4s / timeout exit 3 `{"timedOut":true}`, watch quiet-primed + ordered stream, exit matrix incl. unknown cmd/option/arg, bad token 4, network-down 4, blackhole timeout 15.7s → 4.
5. **NEW attack — tolerant legacy-array branch:** `{items:{}}`, `[1,2]`, HTML error page, `count:-5` envelope, `{items:"nope"}`, `{}` → **all exit 1, single clean line, no stack/ZodError**; only a valid bare array and envelope-with-extra-fields are accepted (extra fields stripped) — exactly as documented. `/messages` strict path untouched (garbage → exit 1).
6. **NEW attack — optsWithGlobals conflicts:** global `--json` before command → exit 2; parent `--limit 5` inherited by child when child silent (sane, worth documenting); child beats parent when both set; bad child value → 2; `-q` vs `--q` coexist; `--base-url` > `--url` > env precedence consistent; `--token` flag beats env (bogus env → exit 4 with flag good); unknown subcommand `messages bogus` → exit 2 "too many arguments".

## Residual (kept the score at 9.0, not higher)
- SIGINT 130 semantics depend on launch mode (wrapper artifact reconfirmed; CLI-side handlers correct).
- Parent-declared filter flags now visible to children — inheritance is sane but undocumented.
- watch baseline polls `limit 200`: >200 new messages between polls would stream late (untested at that scale).

## Artifacts (run 2)
`r1_folders.py`, `r2_flagmatrix.py`, `r3_longargs.py`, `r4_regression.py`, `r5_malformed.py`, `r6_conflicts.py`, `s9_aggregate_run2.py`, `results.json` (87 checks), `final_report.json` (updated schema), `backend-run2.log`, `results-run1.json` + `final_report_run1.json` (history). Backend killed, `.critic-cli/` removed, artifact token scan clean.
