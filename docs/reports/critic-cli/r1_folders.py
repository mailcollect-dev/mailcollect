# RUN2 r1: folders + move battery vs real backend (BUG-B fix verification).
import sys, json
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *

ids = json.loads((REPO / ".critic-cli" / "ids.json").read_text(encoding="utf-8"))

def jdoc(r):
    try:
        return json.loads(r["stdout"])
    except Exception:
        return None

# folders list (bare + sub, json + human)
r = cli(["folders", "--json"]); p = jdoc(r)
ok = r["code"] == 0 and isinstance(p, list) and any(f["name"] == "Inbox" and f["system"] for f in p)
record("R2.folders.list.json", ok, {"n": len(p or []), "keys": sorted((p or [{}])[0].keys())})
r = cli(["folders", "list", "--json"]); p2 = jdoc(r)
record("R2.folders.list-sub.json", r["code"] == 0 and p2 == p, {"match": p2 == p})
r = cli(["folders"])
hl = [l for l in r["stdout"].splitlines() if "\t" in l]
record("R2.folders.human-lines", r["code"] == 0 and len(hl) == len(p), {"lines": len(hl)})

# create + duplicate
r = cli(["folders", "create", "R2 Folder", "--json"]); f1 = jdoc(r)
record("R2.folders.create.json", r["code"] == 0 and f1 and f1["name"] == "R2 Folder" and not f1["system"], {"folder": f1})
r = cli(["folders", "create", "R2 Folder", "--json"])
dup_ok = r["code"] in (0, 1) and "at " not in r["stderr"]  # no crash either way
record("R2.folders.create-duplicate-clean", dup_ok,
       {"code": r["code"], "out": (r["stdout"] + r["stderr"])[:140]})

# move with server-side verification
r = cli(["move", ids["seed01"], "r2 folder"])   # case-insensitive resolve
st, det = api("GET", BASE + "/messages/" + ids["seed01"], tk=main_tk())
record("R2.move.case-insensitive+server-side", r["code"] == 0 and f1["id"] in det["folderIds"],
       {"code": r["code"], "folderIds": det["folderIds"]})
r = cli(["move", ids["seed01"], "R2 Folder", "--json"]); p = jdoc(r)
ok = r["code"] == 0 and p and p["id"] == ids["seed01"] and f1["id"] in p["folderIds"] and p["subject"].startswith("MCSEED01")
record("R2.move.json-is-updated-MessageDetail(reread)", ok, {"code": r["code"], "folderIds": (p or {}).get("folderIds")})
r = cli(["messages", "--json", "--folder", "R2 Folder"]); p = jdoc(r)
record("R2.move.visible-via-folder-filter", r["code"] == 0 and p and p["total"] == 1 and p["items"][0]["id"] == ids["seed01"],
       {"total": (p or {}).get("total")})
r = cli(["move", ids["seed01"], "R2 Folder"])   # idempotent (no PATCH path)
record("R2.move.idempotent", r["code"] == 0, {"code": r["code"]})
r = cli(["move", ids["seed17"], "Archive"]); st2, det2 = api("GET", BASE + "/messages/" + ids["seed17"], tk=main_tk())
stf, fl = api("GET", BASE + "/folders", tk=main_tk())
arch = next(f for f in fl["items"] if f["name"] == "Archive")
record("R2.move.into-system-folder.behavior", r["code"] == 0 and arch["id"] in det2["folderIds"],
       {"code": r["code"], "added": arch["id"] in det2["folderIds"]})
r = cli(["move", ids["seed17"], "no-such-folder-x"])
record("R2.move.unknown-folder-exit1", r["code"] == 1 and "No folder" in r["stderr"], {"code": r["code"], "err": r["stderr"][:100]})
r = cli(["move", "msg_missing_zz", "R2 Folder"])
record("R2.move.missing-message-exit1", r["code"] == 1 and "NOT_FOUND" in r["stderr"], {"code": r["code"]})

# folder delete battery
r = cli(["folders", "delete", "Inbox"]); stf2, fl2 = api("GET", BASE + "/folders", tk=main_tk())
inbox_still = any(f["name"] == "Inbox" for f in fl2["items"])
record("R2.folders.delete-Inbox-guarded", r["code"] == 1 and inbox_still and "VALIDATION" in r["stderr"],
       {"code": r["code"], "err": r["stderr"][:120], "inbox_still": inbox_still})
r = cli(["folders", "delete", "totally-missing-xyz"])
record("R2.folders.delete-unknown-exit1", r["code"] == 1 and "No folder" in r["stderr"], {"code": r["code"]})
r = cli(["folders", "delete", "R2 Folder", "--json"]); p = jdoc(r)
stf3, fl3 = api("GET", BASE + "/folders", tk=main_tk())
gone = not any(f["name"] == "R2 Folder" for f in fl3["items"])
record("R2.folders.delete-json+server-side-gone", r["code"] == 0 and p and p.get("deleted") == f1["id"] and gone,
       {"code": r["code"], "json": p, "gone": gone})
