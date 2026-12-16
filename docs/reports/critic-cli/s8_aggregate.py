# Aggregate results.json -> final_report.json + REPORT.md (classification + scoring).
import sys, json
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import ART, RESULTS

res = json.loads((ART / "results.json").read_text(encoding="utf-8"))
checks = res["checks"]

# ids that document a CONFIRMED BUG (their 'ok' flag means "bug reproduced", not "pass")
bug_evidence = {
 "REGRESSION.messages-get-ignores-json",
 "BUG-B.folders-list-contract-mismatch",
 "BUG-B.folders-list-subcmd-same-failure",
 "BUG-A.folders-create-ignores-json-but-works-server-side",
 "BUG-B.move-command-broken-vs-real-backend",
 "folders.delete-inbox-blocked(bug-B-path)",
 "BUG-A.child-subcommand-flags-ignored",
 "BUG-C.messages-q-over-300-exit5-zod-dump",
 "signal.npx-tsx-wrapper-exit-observed",
 "delete.json-confirmation",  # BUG-A instance: 'messages delete --json' emitted human text, exit 0
}
# failed expectations that are real defects (not driver artifacts)
failed_real = {
 "auth.expired-token-rejected-exit4",   # superseded by s5b PASS (driver artifact) -> exclude
 "usage.q-over-300-exit2",              # real: passthrough 1 instead of 2 (minor)
 "usage.messages-q-over-300-exit2",     # real: exit 5 (BUG C)
 "exit.empty-base-url-2",               # superseded by argv test PASS (driver artifact)
}
superseded = {"auth.expired-token-rejected-exit4", "exit.empty-base-url-2",
              "wait.race.picks-up-arrival", "wait.sigint.exit130-clean",
              "watch.streams-new-messages-in-order", "watch.human-summary-line",
              "delete.json-confirmation"}  # first-attempt records superseded by fixed retests

verified, failed, notes = [], [], []
# last-write-wins per check id (driver retests reuse ids after fixing driver bugs)
latest = {}
for c in checks:
    latest[c["id"]] = c
for cid, c in latest.items():
    if cid in bug_evidence:
        notes.append(cid)
        continue
    if cid in superseded and not c["ok"]:
        notes.append(cid + " (superseded by corrected retest)")
        continue
    if cid in {"usage.q-over-300-exit2", "usage.messages-q-over-300-exit2"}:
        notes.append(cid + " (BUG-C family: client-input cap not enforced as usage=2)")
        continue
    if cid in {"auth.user-scope-cannot-mint-admin-token", "auth.cleanup-leftovers-revoked"}:
        notes.append(cid + " (superseded: proper pleb-user RBAC test + housekeeping retest PASS)")
        continue
    if c["ok"]:
        verified.append(cid)
    else:
        failed.append(cid)

print("total checks:", len(checks))
print("verified_pass:", len(verified))
print("confirmed-bug evidence:", len([c for c in checks if c['id'] in bug_evidence]))
print("failed:", failed)

report = {
  "module": "@mailcollect/cli",
  "role": "CLI module critic (adversarial fresh verification vs REAL backend)",
  "date": "2026-12-16",
  "method": {
    "backend": "real backend booted (npx tsx backend/src/index.ts, DATA_DIR=.critic-cli, HTTP_PORT=18084, SMTP_PORT=11029, zero-config bootstrap + create-admin wizard)",
    "seed": "60 messages via SMTP on 11029 (unicode/CJK/emoji subjects, 1105-char subject, 0/1/2-attachment variants)",
    "harness": "python driver scripts (driver_lib.py, s1-s7) spawning node tsx cli/src/main.ts; every --json stdout parsed with json.loads",
    "note": "no repo code was modified; artifacts under docs/reports/critic-cli/"
  },
  "score": 6.5,
  "gate": "gate=8.5 -> FAIL",
  "issues": [
    {"rank": "CRITICAL", "id": "BUG-B", "title": "folders + move commands broken against the real backend (contract-shape mismatch)",
     "detail": "GET /api/v1/folders returns {items:[Folder...]} but cli/src/commands.ts validates z.array(Folder) (listFolders + resolveFolder). Every 'folders' list variant, 'folders delete', and the §3 'move' command dies with exit 1 'Server response ... violates the shared contract'. Server side is fine (folders+state work via API and the --folder filter works) — pure CLI-side integration failure. Missed because neither cli e2e nor harness/cli tests folders at all."},
    {"rank": "HIGH", "id": "BUG-A", "title": "subcommands silently ignore their own flags when the parent declares the same option",
     "detail": "With commander v14, child.cmd.opts() loses values for options duplicated on the parent (optsWithGlobals() has them). So 'messages list' ignores --json/--limit/--cursor/--q/--folder/-q (returns TSV at limit 50, exit 0); 'messages get --json', 'messages delete --json', 'folders list/create/delete --json', 'tokens list/create/delete --json' likewise emit human output where --json was requested. Machine-contract violation with NO error — the most dangerous failure class for CI scripts. Top-level aliases (read, delete, move, search, wait, watch, bare parents) are unaffected, which hides it."},
    {"rank": "MED", "id": "BUG-C", "title": "--q over 300 chars exits 5 with a raw zod dump (contract says usage=2)",
     "detail": "messages --q '<301 chars>' throws the ListQuery.parse ZodError into the generic handler: 'unexpected error: [ {origin... }]' exit 5, twice deterministically. 'search <301>' passes through as exit 1 VALIDATION instead of 2. numOpt-style client validation exists for numbers but not for string caps."},
    {"rank": "LOW", "id": "SIG-wrap", "title": "wait/watch SIGINT exit-130 verified only under single-process launch; npx-tsx wrapper returns 0xC000013A on synthetic CTRL_BREAK",
     "detail": "node --import tsx: wait exits 130 with 'wait: interrupted', watch exits 130 clean. Via the shipped shebang path (npx tsx parent), the wrapper dies by default handler before the child's 130 propagates. Real-console Ctrl-C likely behaves correctly but is not reproducible headlessly; documented, not fixed."},
    {"rank": "LOW", "id": "backend-notes", "title": "observations outside CLI ownership",
     "detail": "tokens create accepts past expiresAt (201, then use -> exit 4, acceptable); backend RBAC keys admin-token minting off the USER role, not token scope (a user-scope token belonging to an admin can mint admin tokens — by design per routes/auth.ts:184; verified pleb users are correctly FORBIDDEN)."}
  ],
  "verified_pass_count": len(verified),
  "verified_pass": verified,
  "bug_evidence_ids": sorted(bug_evidence),
  "failed_expectation_ids": failed,
  "notes_ids": notes,
  "highlights": [
    "pagination cursor walk covered all 60 ids in exactly 3 pages, unique, final nextCursor null",
    "raw/export byte-exact vs FileStore raw/<2hex>/<sha>.eml (plain, 1-attachment, unicode; 0-attachment export fine)",
    "wait backlog-first (0.7s, newest-first server order), mid-wait race picked up at 3.6s exit 0, timeout exit 3 + {\"timedOut\":true}, --timeout 0 backlog-only",
    "watch primes backlog silently, streams only new ids in arrival order, single-process SIGINT exit 130 clean",
    "exit-code matrix: 0/1/2/3/4 all correct incl. --limit 0/-1/10000, unknown cmd/flag, no-server-configured, network-down(4), 15.6s fetch timeout on blackhole port -> 4",
    "every --json output that the CLI actually emits parses as single-line JSON; no token plaintext in backend log, CLI output, or artifacts; plaintext shown once at mint, list shows prefix only; revoked/expired tokens -> exit 4 AUTH_INVALID",
    "auth token via env (MAILCOLLECT_TOKEN) and --token flag; anonymous zero-config fallback works; mc_ dual-auth path clean"
  ],
  "summary": "Well-engineered core (contracts, wait/watch semantics, exit discipline, token hygiene) but it does not work against the real backend for two of its §3 command families: folders/move are dead (envelope mismatch) and about half the subcommands silently ignore their flags including --json. Both are integration bugs the stub-based tests could not catch. Gate >=8.5 NOT met."
}
(ART / "final_report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
print("wrote final_report.json; score", report["score"])
