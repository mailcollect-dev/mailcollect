# Step 6: exit-code contract + resilience matrix (backend still up).
import sys, json
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *

def no_url(args):
    import os as _os
    import subprocess
    e = dict(_os.environ)
    for k in ("MAILCOLLECT_URL", "MAILCOLLECT_BASE_URL", "MAILCOLLECT_TOKEN"):
        e.pop(k, None)
    p = subprocess.run([NODE, TSX, CLI_MAIN] + args, capture_output=True, env=e, cwd=str(REPO), timeout=60)
    return {"code": p.returncode, "stderr": p.stderr.decode(errors="replace")}

cases = [
    (["messages", "--limit", "0"], 2, "usage"),
    (["messages", "--limit", "-1"], 2, "usage"),
    (["messages", "--limit", "10000"], 2, "usage"),
    (["messages", "--limit", "abc"], 2, "usage"),
    (["messages", "--bogus"], 2, "unknown option on parent"),
    (["boguscommand"], 2, "unknown command"),
    (["wait", "--timeout", "-5"], 2, "usage"),
    (["wait", "--poll", "10"], 2, "poll min 50"),
    (["watch", "--interval", "10"], 2, "interval min 100"),
    (["--version"], 0, "version"),
    (["--help"], 0, "help"),
    (["messages", "--help"], 0, "help on parent"),
    (["messages", "get"], 2, "missing arg"),
]
detail = {}
allok = True
for args, want, why in cases:
    r = cli(args)
    ok = r["code"] == want
    allok &= ok
    detail[" ".join(args)] = {"code": r["code"], "want": want, "ok": ok, "err": r["stderr"][:80]}
record("exit.usage-matrix-all-correct", allok, detail)

r = cli(["--version"])
record("exit.version-output", r["code"] == 0 and "0.1.0" in r["stdout"], {"out": r["stdout"].strip()})
r = no_url(["messages", "--json"])
record("exit.no-server-configured-2", r["code"] == 2 and "MAILCOLLECT_URL" in r["stderr"], {"code": r["code"], "err": r["stderr"][:120]})
r = cli(["messages", "--json", "--limit", "1"], base_url="")
record("exit.empty-base-url-2", r["code"] == 2, {"code": r["code"], "err": r["stderr"][:80]})

# bare invocation (no args) -> usage exit 2
import subprocess
p = subprocess.run([NODE, TSX, CLI_MAIN], capture_output=True, env=dict(os.environ), cwd=str(REPO), timeout=60)
record("exit.no-args-prints-help-exit2", p.returncode == 2 and b"Usage" in p.stdout, {"code": p.returncode})

# --url alias works and --base-url wins? (both given: baseUrl opt first in resolution)
r = cli(["messages", "--json", "--limit", "1"], base_url=None, extra_env={"MAILCOLLECT_URL": HTTP})
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
record("env.MAILCOLLECT_URL-consumed", r["code"] == 0 and p and p["total"] >= 55, {"total": (p or {}).get("total")})
r = cli(["messages", "--json", "--limit", "1"], extra_env={"MAILCOLLECT_BASE_URL": "127.0.0.1:18084"})
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
record("env.BASE_URL-host:port-normalized", r["code"] == 0 and p, {"code": r["code"]})

# --q longer than the shared 300-char cap: USAGE(2) expected by contract
long_q = "z" * 301
r = cli(["search", long_q, "--json"])
record("usage.q-over-300-exit2", r["code"] == 2, {"code": r["code"], "err": r["stderr"][:160]})
r = cli(["messages", "--json", "--q", long_q])
record("usage.messages-q-over-300-exit2", r["code"] == 2, {"code": r["code"], "err": r["stderr"][:160]})

# --folder unknown name -> 0 with empty list (server-side filter semantics)
r = cli(["messages", "--json", "--folder", "folder-that-does-not-exist"])
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
record("filter.unknown-folder-empty-not-error", r["code"] == 0 and p and p["total"] == 0, {"code": r["code"], "total": (p or {}).get("total")})

# unicode + huge --q and --subject survive the round trip
r = cli(["messages", "--json", "--subject", "\u4f60\u597d"])
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
record("filter.unicode-subject-query", r["code"] == 0 and p and p["total"] == 1, {"total": (p or {}).get("total")})
r = cli(["messages", "--json", "--subject", "x" * 1100])
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
record("filter.huge-subject-query", r["code"] == 0 and p and p["total"] == 1, {"total": (p or {}).get("total")})

# --unread filter: mark one read via API then filter (server-side verification)
ids = json.loads((REPO / ".critic-cli" / "ids.json").read_text(encoding="utf-8"))
api("PATCH", BASE + "/messages/" + ids["seed01"] + "/state", body={"read": True}, tk=main_tk())
r = cli(["messages", "--json", "--unread", "--limit", "200"])
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
unread_ids = {i["id"] for i in (p or {}).get("items", [])}
record("filter.unread-excludes-read", r["code"] == 0 and ids["seed01"] not in unread_ids and len(unread_ids) >= 50, {"unread_total": (p or {}).get("total")})
