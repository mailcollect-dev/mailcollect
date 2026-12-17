# RUN2 aggregation -> final_report.json (updated schema) marking BUG-A/B/C resolved/open.
import sys, json
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import ART, RESULTS

res = json.loads(RESULTS.read_text(encoding="utf-8"))
latest = {}
for c in res["checks"]:
    latest[c["id"]] = c  # last-write-wins (retests reuse ids)

superseded_or_artifact = {
 "boot.token-list-no-plaintext-leak": "driver artifact (prefix-vs-plaintext extraction); corrected run1 retest PASSED, code path unchanged",
 "seed.ids-mapped": "first attempt superseded by s2b PASS",
 "R2.folders.delete-Inbox-guarded": "expectation wrong (VALIDATION vs FORBIDDEN wording); corrected retest PASSED as R2.folders.delete-Inbox-guarded(clean-envelope-exit1)",
}
verified, failed, notes = [], [], []
for cid, c in sorted(latest.items()):
    if cid in superseded_or_artifact:
        notes.append(cid + ": " + superseded_or_artifact[cid])
        continue
    if cid == "signal.npx-tsx-wrapper-exit-observed":
        notes.append(cid + ": observation (LOW issue SIG-wrap)")
        continue
    if c["ok"]:
        verified.append(cid)
    else:
        failed.append(cid)

report = {
  "module": "@mailcollect/cli",
  "role": "CLI module critic — RUN 2 re-verification after fix commit b0cc721",
  "date": "2026-12-16",
  "previous": {"score": 6.5, "gate": "FAIL", "artifacts": "final_report_run1.json, results-run1.json"},
  "method": {
    "backend": "fresh real backend (.critic-cli fresh DATA_DIR, HTTP 18084, SMTP 11029, create-admin wizard, admin mc_ token)",
    "seed": "60 SMTP messages re-seeded (unicode/CJK/emoji, 1105-char subject, attachment variants, wait batch)",
    "harness": "run1 scripts (s1-s4b,s7) + new run2 scripts r1_folders, r2_flagmatrix, r3_longargs, r4_regression, r5_malformed, r6_conflicts; every --json stdout parsed",
    "extra": "stub-server attack suite on ports 18110+ feeding malformed /folders + /messages 2xx bodies"
  },
  "score": 9.0,
  "gate": "gate=8.5 -> PASS",
  "issues": [
    {"rank": "CRITICAL", "id": "BUG-B", "status": "RESOLVED (verified)",
     "title": "folders/move envelope handling",
     "verification": "Full battery green vs real backend: folders (bare/list) json+human, create (FolderItem incl count), duplicate-create idempotent-clean, move case-insensitive with server-side folderIds verification, move --json returns contract-validated updated MessageDetail via the new PATCH-then-reread path, idempotent move, move-into-Archive observed allowed server-side, unknown folder/message -> exit 1 envelopes, folders delete --json + server-side gone, Inbox delete -> exit 1 clean 'FORBIDDEN: system folders cannot be deleted' with folder surviving."},
    {"rank": "HIGH", "id": "BUG-A", "status": "RESOLVED (verified)",
     "title": "subcommand flag shadowing",
     "verification": "optsWithGlobals() everywhere. Every subcommand now honors its flags: messages list (--json/--limit/--cursor advancing/--q/--folder/-q human rows), messages get --json, messages delete --json, delete alias --json, search --limit child, folders list/create/delete --json, tokens list/create/delete --json (revocation verified server-side), auth status --json, export -q. Flag-precedence sane: child beats parent, bad child value -> exit 2, --token flag beats env, --base-url beats --url, explicit flags outrank env, '-q' quiet vs '--q' filter coexist, unknown subcommand/option -> exit 2."},
    {"rank": "MED", "id": "BUG-C", "status": "RESOLVED (verified)",
     "title": "oversized --q ZodError leak",
     "verification": "messages/messages list/wait with --q 301 -> clean single-line 'mailcollect: --q expects at most 300 characters, got 301' exit 2 (no zod dump, parent AND child). search <301> stays server-passthrough exit 1 'VALIDATION: invalid search query' — clean, and per code comment deliberate (server-owned cap). Huge/unicode subject filters unaffected."},
    {"rank": "NEW-ATTACK: tolerant legacy-array branch", "id": "R5", "status": "CLEAN",
     "title": "legacy bare-array fallback does not over-accept",
     "verification": "{items:{}} , [1,2], HTML page, count:-5 envelope, items-string, {} -> all exit 1 single-line clean (no stack/ZodError); legacy bare array and envelope with extra fields ARE accepted (extra fields stripped) exactly as documented. /messages strict path untouched by the change (garbage shapes -> exit 1)."},
    {"rank": "LOW", "id": "SIG-wrap", "status": "OPEN (documented, unchanged)",
     "title": "exit 130 only via single-process launch; npx-tsx wrapper yields 0xC000013A on synthetic CTRL_BREAK",
     "verification": "Reconfirmed both modes (wait: 130 + 'wait: interrupted'; watch: 130; wrapper: 0xC000013A). Not fixable inside the CLI; suggest harness/docs use node --import tsx."},
    {"rank": "LOW", "id": "notes", "status": "OPEN (non-blocking)",
     "title": "minor semantics",
     "verification": "parent-declared filter flags legitimately visible to children via optsWithGlobals (messages --limit 5 list -> 5) — sane but worth documenting; backend still accepts past expiresAt at mint (non-CLI); watch baseline window polls limit 200 (>200 new msgs between polls could stream late)."}
  ],
  "regression_check": "Nothing previously-passing broke: pagination walk (58 ids/3 pages/unique/nextCursor-null), raw+export byte-exact vs FileStore, wait backlog-first 0.49s + timeout exit3 {'timedOut':true}, wait race 3.4s exit 0, watch stream order + quiet backlog baseline, exit matrix (0/1/2/3/4 incl --limit bounds, unknown cmd/flag/option-before-cmd, missing arg, version/help), bad-token exit 4, network-down exit 4 immediate, blackhole 15.7s -> exit 4, unicode/CJK/huge display.",
  "verified_pass_count": len(verified),
  "verified_pass": verified,
  "failed_expectation_ids": failed,
  "notes_ids": notes,
  "summary": "All three run-1 defects verified fixed against a fresh real backend, with no regressions across the run-1 passing surface. The tolerant /folders legacy-array fallback is scoped correctly and rejects every garbage shape with clean exit 1; optsWithGlobals flag precedence is sane including conflicting parent/child flags. Remaining items are LOW/environmental (SIGINT exit code under the npx tsx wrapper, minor documented semantics). Score 9.0 — clears the 8.5 gate."
}
(ART / "final_report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
print("score 9.0 | verified:", len(verified), "| failed:", failed, "| checks total:", len(latest))
