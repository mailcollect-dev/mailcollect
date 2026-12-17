# RUN2 r4: regression battery — things that passed in run1 must still pass.
import sys, json, hashlib
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *

ids = json.loads((REPO / ".critic-cli" / "ids.json").read_text(encoding="utf-8"))
DATA = REPO / ".critic-cli"

def jdoc(r):
    try:
        return json.loads(r["stdout"])
    except Exception:
        return None

# pagination walk (58 live msgs after r2 deletes: pages of 20 until cursor null)
r = cli(["messages", "--json", "--limit", "20"]); p = jdoc(r)
total = p["total"]; seen = [i["id"] for i in p["items"]]; cur = p["nextCursor"]; pages = 1
while cur and pages < 10:
    r = cli(["messages", "--json", "--limit", "20", "--cursor", cur])
    p = jdoc(r)
    if not p:
        break
    seen += [i["id"] for i in p["items"]]; cur = p["nextCursor"]; pages += 1
record("R2.regr.pagination-walk-covers-total", pages >= 3 and len(set(seen)) == total and cur is None,
       {"pages": pages, "unique": len(set(seen)), "total": total})

# raw byte-exact vs FileStore
r = cli(["messages", "raw", ids["seed17"]]); raw = r["raw_stdout"]
sha = hashlib.sha256(raw).hexdigest(); fp = DATA / "raw" / sha[:2] / (sha + ".eml")
record("R2.regr.raw.byte-exact", r["code"] == 0 and fp.exists() and fp.read_bytes() == raw, {"bytes": len(raw)})
r = cli(["messages", "raw", ids["unicode"]]); raw2 = r["raw_stdout"]
sha2 = hashlib.sha256(raw2).hexdigest()
record("R2.regr.raw.unicode-byte-exact", fp_ok := ((DATA / "raw" / sha2[:2] / (sha2 + ".eml")).exists() and (DATA / "raw" / sha2[:2] / (sha2 + ".eml")).read_bytes() == raw2), {"bytes": len(raw2)})

# export byte-exact
outp = ART / "r4-export.eml"
r = cli(["export", ids["seed17"], "-o", str(outp)])
record("R2.regr.export.byte-exact", r["code"] == 0 and outp.read_bytes() == raw, {"bytes": outp.stat().st_size})

# wait backlog-first still immediate + timeout contract
import time
t0 = time.time()
r = cli(["wait", "--subject", "WAITBATCH", "--json"]); p = jdoc(r); el = time.time() - t0
record("R2.regr.wait.backlog-first", r["code"] == 0 and el < 5 and p and p["subject"].startswith("WAITBATCH-"), {"secs": round(el, 2)})
r = cli(["wait", "--subject", "NOPE-r2", "--timeout", "2", "--json"]); p = jdoc(r)
record("R2.regr.wait.timeout-exit3", r["code"] == 3 and p == {"timedOut": True}, {"code": r["code"]})

# usage/exit matrix subset
cases = [(["messages", "--limit", "0"], 2), (["messages", "--limit", "10000"], 2), (["bogus"], 2),
         (["messages", "--bogus"], 2), (["messages", "get"], 2), (["--version"], 0), (["--help"], 0),
         (["messages", "get", "msg_missing_qq"], 1)]
allok, det = True, {}
for args, want in cases:
    r = cli(args)
    allok &= (r["code"] == want)
    det[" ".join(args)] = r["code"]
record("R2.regr.exit-matrix-subset", allok, det)

# auth bad token -> 4
r = cli(["auth", "status"], tk="mc_" + "beef" * 6)
record("R2.regr.auth.bad-token-exit4", r["code"] == 4 and "AUTH_INVALID" in r["stderr"], {"code": r["code"]})

# unicode + huge display
r = cli(["read", ids["unicode"], "--json"]); p = jdoc(r)
record("R2.regr.unicode-detail", r["code"] == 0 and p and p["subject"] == "Report \u2713 \u2014 caf\u00e9 \u2615 \U0001f680 na\u00efve", {})
r = cli(["messages", "--subject", "Ci"])
hl = next((l for l in r["stdout"].splitlines() if "Ci" in l), "")
record("R2.regr.unicode-human-line", "\u4f60\u597d" in hl, {"line": hl[:60]})
