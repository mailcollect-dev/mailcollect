# Step 3: full command matrix vs the live backend (list/pagination/search/get/raw/
# export/delete/move/folders/auth/tokens + --json validity on every read cmd).
import sys, json, hashlib, re
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *
from pathlib import Path

ids = json.loads((REPO / ".critic-cli" / "ids.json").read_text(encoding="utf-8"))
DATA = REPO / ".critic-cli"
json_ok_count = 0

def ok_json(name, r, pred=lambda p: True):
    """assert exit 0 + stdout parses as one JSON doc + predicate."""
    global json_ok_count
    parsed = None
    try:
        parsed = json.loads(r["stdout"])
        json_ok_count += 1
    except Exception:
        pass
    good = r["code"] == 0 and parsed is not None and pred(parsed)
    record(name, good, {"code": r["code"], "head": r["stdout"][:120]})
    return parsed

# --- list + pagination -------------------------------------------------------
r, p = cli_json(["messages", "--json", "--limit", "20"])
ok_json("list.page1.json", r, lambda x: len(x["items"]) == 20 and x["total"] == 60 and x["nextCursor"])
seen, cursor = [i["id"] for i in p["items"]], p["nextCursor"]
pages = 1
while cursor and pages < 10:
    r, p = cli_json(["messages", "--json", "--limit", "20", "--cursor", cursor])
    if not p:
        break
    seen += [i["id"] for i in p["items"]]
    cursor = p["nextCursor"]
    pages += 1
record("list.pagination.covers-all-60-in-3-pages",
       pages == 3 and len(set(seen)) == 60 and cursor is None,
       {"pages": pages, "unique_ids": len(set(seen)), "final_cursor": cursor})

r = cli(["messages", "--limit", "10"])
out_lines = [l for l in r["stdout"].splitlines() if l.strip()]
status_line = [l for l in r["stderr"].splitlines() if "of" in l]
record("list.human-mode-rows-and-status", r["code"] == 0 and len(out_lines) == 10 and status_line,
       {"rows": len(out_lines), "status": status_line})
r = cli(["messages", "--limit", "10", "-q"])
record("list.quiet-suppresses-status", r["code"] == 0 and "of" not in r["stderr"], {"stderr": r["stderr"][:80]})
r, p2 = cli_json(["messages", "list", "--json", "--limit", "20"])
record("list.alias-messages-list", r["code"] == 0 and [i["id"] for i in p2["items"]] == [i["id"] for i in json.loads(cli(['messages','--json','--limit','20'])["stdout"])["items"]], {"code": r["code"]})

# --- search -----------------------------------------------------------------
r, p = cli_json(["search", "pineapple", "--json"])
ok_json("search.keyword", r, lambda x: x["total"] == 1 and x["items"][0]["id"] == ids["seed17"])
r, p = cli_json(["search", "caf", "--json"])
record("search.unicode-prefix", r["code"] == 0 and p and p["total"] == 1, {"total": (p or {}).get("total")})
r = cli(["search", "zzz-nothing-here", "--json"])
ok_json("search.no-match-empty", r, lambda x: x["total"] == 0)

# --- get / read -------------------------------------------------------------
r, p = cli_json(["messages", "get", ids["seed17"], "--json"])
ok_json("get.detail", r, lambda x: x["subject"] == "MCSEED17 baseline message" and x["id"] == ids["seed17"])
r2 = cli(["read", ids["seed17"], "--json"])
record("get.read-alias-equal", r2["code"] == 0 and json.loads(r2["stdout"])["id"] == ids["seed17"], {"code": r2["code"]})
r = cli(["messages", "get", "msg_does_not_exist"])
record("get.nonexistent.exit-code", r["code"] == 1, {"code": r["code"], "err": r["stderr"][:160]})
record("get.nonexistent.error-surface", "NOT_FOUND" in r["stderr"], {"err": r["stderr"][:160]})

# --- raw byte-exact vs FileStore ---------------------------------------------
def raw_matches_store(msg_id, tag):
    r = cli(["messages", "raw", msg_id])
    raw = r["raw_stdout"]
    sha = hashlib.sha256(raw).hexdigest()
    fp = DATA / "raw" / sha[:2] / (sha + ".eml")
    good = r["code"] == 0 and fp.exists() and fp.read_bytes() == raw and len(raw) > 0
    record(f"raw.byte-exact.{tag}", good, {"bytes": len(raw), "filestore": str(fp.relative_to(DATA)) if fp.exists() else "MISSING"})
    return raw

raw17 = raw_matches_store(ids["seed17"], "plain")
rawatt = raw_matches_store(ids["att1"], "one-attachment")
rawuni = raw_matches_store(ids["unicode"], "unicode")

# --- export ------------------------------------------------------------------
out1 = ART / "export1.eml"; out2 = ART / "export2.eml"; out3 = ART / "export3.eml"
r = cli(["export", ids["seed17"], "-o", str(out1)])
record("export.file.byte-exact", r["code"] == 0 and out1.exists() and out1.read_bytes() == raw17,
       {"bytes": out1.stat().st_size if out1.exists() else 0, "stderr": r["stderr"][:120]})
r = cli(["export", ids["att1"], "--output", str(out2)])
record("export.long-flag.attachment-msg", r["code"] == 0 and out2.read_bytes() == rawatt, {"bytes": len(out2.read_bytes())})
r = cli(["export", ids["plain0"], "-o", str(out3)])
record("export.zero-attachments", r["code"] == 0 and out3.stat().st_size > 0, {"bytes": out3.stat().st_size})
r = cli(["export", ids["seed17"]])
record("export.stdout-when-no-o", r["code"] == 0 and r["raw_stdout"] == raw17, {"bytes": len(r["raw_stdout"])})
sha = hashlib.sha256(rawatt).hexdigest()
attfiles = list((DATA / "raw").rglob("*.eml"))
record("export.filestore-layout", (DATA / "raw" / sha[:2] / (sha + ".eml")).exists() and len(attfiles) == 60,
       {"raw_eml_count": len(attfiles), "layout": "raw/<2hex>/<sha>.eml"})

# --- folders -----------------------------------------------------------------
r, p = cli_json(["folders", "--json"])
sysnames = sorted(f["name"] for f in p if f["system"]) if p else []
ok_json("folders.list.system-set", r, lambda x: all(f["system"] for f in x if f["name"] in ("Inbox", "Starred", "Archive")))
record("folders.system-names-observed", True, {"system": sysnames})
r, p = cli_json(["folders", "create", "Critic F1", "--json"])
f1 = ok_json("folders.create", r, lambda x: x["name"] == "Critic F1" and not x["system"])
r = cli(["folders", "create", "Critic F1", "--json"])
record("folders.create-duplicate-handled", r["code"] in (0, 1) and "CONFLICT" in (r["stderr"] + r["stdout"] or "") or r["code"] == 0,
       {"code": r["code"], "out": (r["stdout"] + r["stderr"])[:160]})

# --- move --------------------------------------------------------------------
r = cli(["move", ids["seed01"], "critic f1"])   # case-insensitive name resolve
st, det = api("GET", BASE + "/messages/" + ids["seed01"], tk=main_tk())
f1id = (f1 or {}).get("id")
record("move.adds-folder-server-side", r["code"] == 0 and det and f1id in det["folderIds"],
       {"code": r["code"], "folderIds": det.get("folderIds") if det else None})
r, p = cli_json(["messages", "--json", "--folder", "Critic F1"])
ok_json("move.visible-via-folder-filter", r, lambda x: x["total"] == 1 and x["items"][0]["id"] == ids["seed01"])
r = cli(["move", ids["seed01"], "Critic F1"])
record("move.idempotent-second-move", r["code"] == 0, {"code": r["code"]})
r = cli(["move", ids["seed01"], "Archive"])
st2, det2 = api("GET", BASE + "/messages/" + ids["seed01"], tk=main_tk())
record("move.into-system-folder.behavior-observed", True,
       {"cli_code": r["code"], "err": r["stderr"][:120], "folderIds_after": det2.get("folderIds") if det2 else None})
r = cli(["move", ids["seed01"], "no-such-folder-xyz"])
record("move.unknown-folder.fails-cleanly", r["code"] == 1 and "No folder" in r["stderr"], {"code": r["code"], "err": r["stderr"][:120]})

# --- folder delete guard ------------------------------------------------------
r = cli(["folders", "delete", "Inbox"])
st3, fl = api("GET", BASE + "/folders", tk=main_tk())
inbox_still = any(f["name"] == "Inbox" for f in fl)
record("folders.delete.system-guard", r["code"] != 0 and inbox_still, {"code": r["code"], "err": r["stderr"][:160]})
r = cli(["folders", "delete", "totally-missing-folder"])
record("folders.delete.unknown", r["code"] == 1, {"code": r["code"], "err": r["stderr"][:120]})

# --- delete -------------------------------------------------------------------
victim = ids["plain0"]
r, p = cli_json(["messages", "delete", victim, "--json"])
ok_json("delete.json-confirmation", r, lambda x: x.get("deleted") == victim)
st4, det4 = api("GET", BASE + "/messages/" + victim, tk=main_tk())
st5, lst = api("GET", BASE + "/messages?limit=1", tk=main_tk())
record("delete.server-side-gone", st4 == 404 and st5 == 200 and lst["total"] == 59,
       {"get_status": st4, "list_total": lst["total"]})
r = cli(["delete", victim])
record("delete.twice-second-fails", r["code"] == 1, {"code": r["code"], "err": r["stderr"][:140]})
r = cli(["delete", "msg_nope_missing"])
record("delete.nonexistent", r["code"] == 1, {"code": r["code"]})

# --- auth status / tokens ------------------------------------------------------
r, p = cli_json(["auth", "status", "--json"])
ok_json("auth.status.admin", r, lambda x: x.get("role") == "admin")
r = cli(["auth", "status"])
record("auth.status.human-passthrough", r["code"] == 0 and "role" in r["stdout"], {"out": r["stdout"][:100]})
r, p = cli_json(["tokens", "--json"])
main_tok = read_token(TOKEN_MAIN)
record("tokens.list.no-plaintext-in-cli-output",
       r["code"] == 0 and p is not None and main_tok not in r["stdout"],
       {"items": len((p or {}).get("items", p or []))})

# --- unicode + huge subject rendering ------------------------------------------
r = cli(["messages", "--json", "--subject", "Report"])
sub = next((i["subject"] for i in json.loads(r["stdout"])["items"] if "café" in i["subject"]), "")
r2 = cli(["messages", "--subject", "Report", "--limit", "20"])
record("unicode.subject-in-json", sub.startswith("Report \u2713"), {"subject": sub[:60]})
record("unicode.subject-in-human-output", "\u2615" in r2["stdout"] and "\U0001f680" in r2["stdout"],
       {"line": next((l for l in r2["stdout"].splitlines() if "caf" in l), "")[:80]})
st, det = api("GET", BASE + "/messages/" + ids["huge"], tk=main_tk())
r, p = cli_json(["messages", "get", ids["huge"], "--json"])
record("huge.subject.detail-roundtrip", det and p and len(p["subject"]) == len(det["subject"]) and len(det["subject"]) > 500,
       {"server_subject_len": len(det["subject"]) if det else None, "cli_subject_len": len(p["subject"]) if p else None})
r = cli(["messages", "--subject", "HUGE", "--limit", "5"])
human_line = next((l for l in r["stdout"].splitlines() if "HUGE" in l), "")
record("huge.subject.human-line", r["code"] == 0 and len(human_line) > 1000, {"human_line_len": len(human_line)})

print("json docs parsed OK:", json_ok_count)
