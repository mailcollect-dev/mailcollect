# RUN2 r6: optsWithGlobals sanity — conflicting global vs subcommand flags,
# url/token precedence.
import sys, json
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *

def jdoc(r):
    try:
        return json.loads(r["stdout"])
    except Exception:
        return None

# --json before any command: program has no such option -> usage 2
r = cli(["--json", "messages"])
record("R6.conflict.global-json-before-cmd-exit2", r["code"] == 2 and "json" in r["stderr"],
       {"code": r["code"], "err": r["stderr"][:120]})

# parent-only flag visible to child (documented inheritance): messages --limit 5 list -> 5
r = cli(["messages", "--limit", "5", "list", "--json"]); p = jdoc(r)
record("R6.conflict.parent-limit-inherited-by-child", r["code"] == 0 and p and len(p["items"]) == 5,
       {"n": len((p or {}).get("items", []))})
# conflicting: parent 9 vs child 3 -> child wins
r = cli(["messages", "--limit", "9", "list", "--json", "--limit", "3"]); p = jdoc(r)
record("R6.conflict.child-wins", r["code"] == 0 and p and len(p["items"]) == 3, {"n": len((p or {}).get("items", []))})
# bad child value with good parent value -> usage 2
r = cli(["messages", "--limit", "9", "list", "--limit", "abc"])
record("R6.conflict.bad-child-limit-exit2", r["code"] == 2, {"code": r["code"], "err": r["stderr"][:100]})
# -q and --q coexist (quiet flag vs query filter)
r = cli(["messages", "list", "-q", "--q", "pineapple", "--json"]); p = jdoc(r)
record("R6.conflict.quiet-vs-query-flag", r["code"] == 0 and p and p["total"] == 1 and r["stderr"].strip() == "",
       {"total": (p or {}).get("total"), "stderr": r["stderr"][:60]})
# --base-url + --url both set: base-url first in resolution (live base-url, dead url -> works)
r = cli(["messages", "--json", "--limit", "1", "--base-url", HTTP, "--url", "http://127.0.0.1:18097"])
p = jdoc(r)
record("R6.conflict.base-url-preferred-over-url", r["code"] == 0 and p, {"code": r["code"]})
# --url dead while env BASE_URL live: explicit flag wins -> network 4 (documented precedence)
r = cli(["messages", "--json", "--limit", "1", "--url", "http://127.0.0.1:18097"],
        extra_env={"MAILCOLLECT_BASE_URL": HTTP})
record("R6.conflict.explicit-url-flags-outrank-env", r["code"] == 4, {"code": r["code"]})
# token: --token flag beats env
r = cli(["auth", "status", "--token", read_token(TOKEN_MAIN)])
ok1 = r["code"] == 0
r = cli(["auth", "status", "--json"], tk="mc_bogus_bogus_bogus")
ok2 = r["code"] == 4
record("R6.conflict.token-flag-beats-env", ok1 and ok2, {"flag_ok": ok1, "bogus_env_code": r["code"]})
# unknown subcommand falls back cleanly (not a crash): messages bogus
r = cli(["messages", "bogus"])
record("R6.conflict.unknown-subcommand-usage2", r["code"] == 2, {"code": r["code"], "err": r["stderr"][:100]})
