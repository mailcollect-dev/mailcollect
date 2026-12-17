# RUN2 r2: --json / flag compliance on EVERY subcommand (BUG-A fix verification).
import sys, json
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *

ids = json.loads((REPO / ".critic-cli" / "ids.json").read_text(encoding="utf-8"))

def jdoc(r):
    try:
        return json.loads(r["stdout"])
    except Exception:
        return None

results = {}

def flagcheck(cid, args, pred, human_pred=None):
    r = cli(args); p = jdoc(r) if "--json" in args else None
    ok = pred(r, p)
    extra = ""
    if human_pred is not None:
        rh = cli([a for a in args if a != "--json"])
        ok = ok and human_pred(rh)
    record(cid, ok, {"code": r["code"], "out": r["stdout"][:60] if not ok else "ok"})
    return r, p

# messages (parent) + list child
flagcheck("R2.flags.messages.json", ["messages", "--json", "--limit", "3"],
          lambda r, p: r["code"] == 0 and p and len(p["items"]) == 3)
r, p = flagcheck("R2.flags.messages-list.json+limit", ["messages", "list", "--json", "--limit", "3"],
          lambda r, p: r["code"] == 0 and p and len(p["items"]) == 3 and p["total"] >= 60)
# child cursor pagination actually advances
r2 = cli(["messages", "list", "--json", "--limit", "3", "--cursor", p["nextCursor"]])
p2 = jdoc(r2)
idsA = [i["id"] for i in p["items"]]; idsB = [i["id"] for i in (p2 or {}).get("items", [])]
record("R2.flags.messages-list.cursor-advances", r2["code"] == 0 and p2 and not set(idsA) & set(idsB),
       {"A": idsA[:1], "B": idsB[:1]})
r, p = flagcheck("R2.flags.messages-list.filters", ["messages", "list", "--json", "--q", "pineapple", "--folder", "Inbox"],
          lambda r, p: r["code"] == 0 and p, human_pred=None)
# child -q and --limit human compliance
rh = cli(["messages", "list", "--limit", "2", "-q"])
rows = [l for l in rh["stdout"].splitlines() if l.strip()]
record("R2.flags.messages-list.human-limit+quiet", rh["code"] == 0 and len(rows) == 2 and rh["stderr"].strip() == "",
       {"rows": len(rows), "stderr": rh["stderr"][:60]})
# messages get --json (was broken)
flagcheck("R2.flags.messages-get.json", ["messages", "get", ids["seed17"], "--json"],
          lambda r, p: r["code"] == 0 and p and p["id"] == ids["seed17"])
flagcheck("R2.flags.read.json", ["read", ids["seed17"], "--json"],
          lambda r, p: r["code"] == 0 and p and p["id"] == ids["seed17"])
# messages delete --json + top-level delete --json on missing ids (no mutation, code 1, but check flag on success path below)
r, p = flagcheck("R2.flags.messages-delete.json", ["messages", "delete", ids["huge"], "--json"],
                 lambda r, p: r["code"] == 0 and p == {"deleted": ids["huge"]})
r = cli(["delete", ids["att2"], "--json"])
record("R2.flags.delete-alias.json", r["code"] == 0 and jdoc(r) == {"deleted": ids["att2"]}, {"code": r["code"], "out": r["stdout"][:50]})
# search child json + limit
r = cli(["search", "MCSEED", "--json", "--limit", "5"]); p = jdoc(r)
record("R2.flags.search.limit-child", r["code"] == 0 and p and len(p["items"]) == 5, {"n": len((p or {}).get("items", []))})
# folders children
flagcheck("R2.flags.folders-list.json", ["folders", "list", "--json"], lambda r, p: r["code"] == 0 and isinstance(p, list))
r, p = flagcheck("R2.flags.folders-create.json", ["folders", "create", "FlagProbe", "--json"],
                 lambda r, p: r["code"] == 0 and p and p["name"] == "FlagProbe")
if p:
    rd = cli(["folders", "delete", p["id"], "--json"])
    record("R2.flags.folders-delete.json", rd["code"] == 0 and jdoc(rd) == {"deleted": p["id"], "name": "FlagProbe"},
           {"out": rd["stdout"][:80]})
# tokens children (create -> use -> delete --json everywhere)
r = cli(["tokens", "list", "--json"]); p = jdoc(r)
record("R2.flags.tokens-list.json", r["code"] == 0 and p and "items" in p, {"out": r["stdout"][:60]})
r = cli(["tokens", "create", "flagprobe", "--json", "--scopes", "user"]); p = jdoc(r)
okc = r["code"] == 0 and p and isinstance(p.get("token"), str) and p["token"].startswith("mc_")
record("R2.flags.tokens-create.json", okc, {"out": r["stdout"][:60]})
if okc:
    tid = p["id"]
    rd = cli(["tokens", "delete", tid, "--json"])
    record("R2.flags.tokens-delete.json", rd["code"] == 0 and jdoc(rd) == {"deleted": tid}, {"out": rd["stdout"][:60]})
    st, lst = api("GET", BASE + "/auth/tokens", tk=main_tk())
    rev = next((it for it in lst["items"] if it["id"] == tid), None)
    record("R2.flags.tokens-delete.server-side-revoked", rev is not None and rev.get("revokedAt") is not None, {})
# auth status child
flagcheck("R2.flags.auth-status.json", ["auth", "status", "--json"], lambda r, p: r["code"] == 0 and p and p.get("role") == "admin")
# wait + watch --json already covered in r4 (timing-sensitive)
# move --json covered in r1; export -q human
r = cli(["export", ids["seed01"], "-o", str(ART / "r2-export.eml"), "-q"])
record("R2.flags.export.quiet", r["code"] == 0 and r["stderr"].strip() == "" and (ART / "r2-export.eml").stat().st_size > 0,
       {"stderr": r["stderr"][:60]})
