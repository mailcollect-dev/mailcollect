# fix-round-3 report — mailcollect web (mock) green gate

Date: 2026-12-15 · App: Nuxt 4 + @nuxt/ui v3 mock under app/server/api/v1 · Dev server: :3105

## GREEN GATE — PASS
`node docs/reports/fix-round-3/gate.mjs http://localhost:3105` → exit 0

GATE: PASS (zero-budget clean=true, behavior fails=0)
- 20/20 route records PASS across 1440x900 and 390x844:
  anon-root, anon-inbox-keys, unread-open (html/text/raw + load-images),
  settings-filters, admin-users-via-index, admin-users, admin-rules,
  admin-webhooks, admin-audit, live-simulate-admin
- Zero budget: 0 console errors, 0 pageerrors, 0 failed requests,
  0 HTTP 4xx/5xx, 0 horizontal overflow at 390x844 (scrollWidth == innerWidth
  on every mobile record, incl. /admin/audit)
- Artifacts: gate.json (full JSON log), shots/*.png (30 screenshots)

## What was verified / fixed this round
1. Tailwind CSS really emits: stylesheets count 8-14 per page, header height
   56px + border, styled screenshots visually confirmed (three-pane inbox at
   1440, mobile audit at 390 — no unstyled fragments).
2. WS live pipeline: browser socket reaches onopen (mode dot bg-success),
   admin POST /ingest/simulate -> server broadcast -> "1 new — refresh" pill
   appears in both viewports (live-simulate-admin record). Node client also
   sees OPEN + hello frame.
3. Hydration: color-mode icon stable (no monitor/sun mismatch), no
   "Failed to resolve component" — UEmptyState usages resolved.
4. Unread message open: read flips via localUpdate (readAfterOpen=true for
   every unread-open record in both viewports); html/text/raw tabs +
   load-images alert behavior checked.
5. Critic leftovers:
   - system folders (Inbox/Starred/Archive) created on user create AND on
     setup create-admin (ensureSystemFolders) — probe verified after dev/fresh
   - anon on a no-admin instance lands on /inbox, never bounced to /setup;
     /setup only served explicitly (probe verified end-to-end)
   - /admin/audit 390 overflow: gone
   - ALLOW/DENY badges + "matches all" rule display: checked true
   - mobile j/s/e keyboard keys: works at 390 (star toggle + archive toast)
6. Route alignment to real backend (wave-3 ready): canonical paths
   /auth/me, /auth/me/preferences, /auth/setup-status, /auth/create-admin,
   /auth/tokens, /admin/audit-log on both mock server and client fetches;
   old /setup/* and /me/prefs, /me/tokens kept as thin alias re-export files
   (correct depth: ../auth/... from setup/, ../../auth/... from me/tokens/).
   Dev log shows zero RollupError; all aliases return 200.
7. Gate hardening along the way: Playwright isVisible() ignores timeout
   (AdminWarningModal mounts late) — switched to waitFor so the Keep
   dismissal actually fires and adminWarningSeen persistence is asserted
   (warningDismissed=true on all admin records).

## Unit + types
- pnpm --filter @mailcollect/app test: 3 files / 24 tests green (incl. new
  condition-builder tests)
- pnpm --filter @mailcollect/app typecheck: green

## Files
- docs/reports/fix-round-3/gate.mjs — Playwright gate (kept, rerunnable)
- docs/reports/fix-round-3/gate.json + shots/ — evidence
- docs/reports/fix-round-3/REPORT.md + gate-run.log — this report
- app/** changes: listed above (aliases, ensureSystemFolders, error envelope,
  ws handler, hydration fixes)

## Notes for wave 3
- ingest/simulate requires a signed-in user (401 for anon) by design.
- Gate resets anonymous prefs at start for determinism; dev/fresh probe is a
  separate probe, not part of the zero-error gate.
- Dev server on :3105 was killed after the canonical run.
