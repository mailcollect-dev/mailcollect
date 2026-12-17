# L3 — 'Move to folder' (integration critic parity gap)

**Verdict: DONE — all gates green.** App now has honest *Move to folder* UI
(REPLACE membership semantics) in both the inbox selection toolbar and the
MessageView action row, wired through the existing
`PATCH /api/v1/messages/:id/state {folderIds:[...]}` contract, with optimistic
eviction, undo toasts, and batch (multi-select) support.

## What was built

| Surface | Behaviour |
|---|---|
| `inbox.vue` selection toolbar | Appears when ≥1 row checkbox is ticked: `N selected` + multi-select `USelectMenu` (placeholder "Move to folder…") + `Move` + `Clear`. Batch = sequential PATCHes, ONE summary toast (`Moved N messages to X`) with a single Undo action restoring every captured previous set. |
| `MessageView.vue` action row | Dedicated "Move to folder:" row (own flex-wrap line — keeps 390px overflow gate clean): multi-select `USelectMenu` + `Move` button → `Moved to X` toast with Undo. |
| Checkboxes | `MessageRow` (flat list, `data-testid="msg-check"`), `ThreadRow` header (checks/unchecks all thread members) + expanded per-message rows. Click/keys stopped so selecting never opens the row. |
| `useMessages.moveToFolders(id, folderIds)` | Optimistic: mutate local `folderIds`, evict from the current view via existing `removeFromLists` when the new set no longer matches the view (`staysInView` mirrors server scoping: inbox view = Inbox-membership ∧ ¬Archive; archive/user views = membership; starred view = star FLAG; searches unscoped). PATCH failure → rollback + reload + throw. Callers capture previous `folderIds` BEFORE the patch (undo contract). |
| Undo | `restoreFolders` (single, existing) / new `restoreFoldersAll` (batch: N PATCHes + ONE list reload). |
| `useFolders` | New `inboxId` + `moveDestinations` computed: destinations = Inbox + Archive + user folders; the system **Star/Starred row is excluded** (star = flag, not folder membership). Verb is *Move to folder* (REPLACE), visually and textually separate from the additive *Add label* filter concept on settings. |

## Mock handler check (read-only)

`app/server/api/v1/messages/[id]/state.patch.ts` **accepts the `{folderIds}`
replace shape** (validates folder ownership, then `st.folderIds = patch.folderIds`) —
no note-needed mismatch; app wired as-is against the same contract the real
backend serves.

## Files touched (owned scope only)

- `app/app/composables/useMessages.ts` — `checkedIds`/`toggleChecked`/`clearChecked`, `staysInView`, `moveToFolders`, `restoreFoldersAll`
- `app/app/composables/useFolders.ts` — `inboxId`, `moveDestinations`
- `app/app/pages/inbox.vue` — selection toolbar + batch move orchestration + undo
- `app/app/components/MessageView.vue` — move picker row + `doMove`/`undoMove`
- `app/app/components/MessageRow.vue`, `ThreadRow.vue` — checkboxes
- `app/test/move-to-folder.test.ts` — NEW (7 tests); `app/vitest.config.ts` — added `#shared` alias for composable unit tests
- `docs/reports/l3-move/` — this report, scripts, screenshots

## Test / live matrix

| Gate | Result | Evidence |
|---|---|---|
| `pnpm run typecheck` | green | terminal run, "Types generated in .nuxt" + `tsc` clean |
| `vitest run --config vitest.config.ts` | **31/31 pass** (7 new) | unit tests below |
| `nuxt build` | green | "Build complete" (client+server+nitro) |
| harness web `run-all.mjs --mode web --base-url :3117` | **12/12 PASS, 0 issues** | `docs/reports/2026-12-17T21-47-14Z/web.json` (+ copy in `l3-move/harness-web/`) |
| LIVE mock-mode Playwright (`live-mock.mjs`, built app :3117) | **PASS 9 steps, 0 pageerrors** | quick-fill login → create 'Proj X' → MessageView single move (evicted from Inbox) → toast Undo restores → multi-select 2 → exactly ONE toast "Moved 2 messages to Proj X" → both evicted → Proj X view shows both → API truth: Proj X holds exactly the 2 moved. Starred correctly absent from destination options (asserted). `shots/01..05*.png`, `live-mock-result.json` |
| LIVE proxy-mode spot (`live-proxy.mjs`, backend `DATA_DIR=$TMPDIR/mc-l3` :18088 + SMTP :11031, app :3118) | **PASS 9 steps, 0 pageerrors** | form-login e3@mc.test (quick-fill correctly hidden in proxy mode), seeded 1 msg via SMTP (`seed_one.mjs`), sidebar 'Proj X', move the seeded msg: Inbox badge 6→5, Proj X badge 1 (real-backend `/folders/counts` dump in log), Proj X view shows it, Undo → badge back to 6, backend confirms Proj X empty again. `shots/10..12*.png`, `live-proxy-result.json` |
| Proxy baseline noise | documented, NOT feature-caused | `control-proxy.mjs` (login-only, zero move actions) reproduces the identical 3 console items: anonymous `/auth/me/preferences` 401 + 2× WS 426 handshake. Novel errors vs baseline: 0; pageerrors: 0. |

### Unit test coverage (`app/test/move-to-folder.test.ts`)

1. PATCH body is exactly `{ folderIds: [...] }` (replace, not union) and the row is
   evicted from the Inbox list **before** the server answers (optimistic).
2. Row kept when new membership still matches the current view.
3. PATCH failure → membership rolled back + list reloaded + error surfaced.
4. Undo (`restoreFolders`) PATCHes the captured previous set, reload re-shows the row.
5. Batch undo (`restoreFoldersAll`) → one PATCH per captured set + a single reload.
6. Archive mirror: `archive()` PATCHes prev+Archive (additive) — distinct wire shape.
7. `toggleChecked`/`clearChecked` selection state.

Note: the app test dir had **no pre-existing archive unit tests** (only pure
shared-util specs); the new file creates the composable-testing pattern
(minimal Nuxt auto-import shims + `#shared` alias) and covers archive parity
inside it. The unit test immediately caught a real bug during development
(`inboxId` case-compare `toLowerCase() === 'Inbox'` never matching) — fixed.

## Ops

- Servers: mock :3117, proxy app :3118, backend :18088 all killed (background
  sessions + orphan port holders via `Stop-Process`); ports verified free;
  remaining `node.exe` PIDs inspected and belong to the Strata host app (untouched).
- `DATA_DIR` (`$TMPDIR/mc-l3`) removed.
- No git operations (repo rule), `backend/**`, `app/server/**`, `shared/**` untouched.

## Known limitations (honest)

- Threading: batch move of a checked thread moves all its messages (ThreadRow
  header checkbox checks the whole thread); flat list is the primary flow.
- The move picker requires ≥1 selected destination (empty selection is blocked
  rather than silently hiding messages from every folder view).
- Proxy-mode WS 426/anonymous 401 baseline noise predates L3 (see control run);
  worth a separate parity item.
