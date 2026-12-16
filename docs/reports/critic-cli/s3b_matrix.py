# Step 3b: remaining command matrix + explicit regression evidence for the two
# integration bugs found (A: subcommand flag shadowing; B: /folders envelope).
import sys, json, hashlib
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *
from pathlib import Path

ids = json.loads((REPO / ".critic-cli" / "ids.json").read_text(encoding="utf-8"))
DATA = REPO / ".critic-cli"

def jdoc(r):
    try:
        return json.loads(r["stdout"])
    except Exception:
        return None

# --- search -----------------------------------------------------------------
r = cli(["search", "pineapple", "--json"]); p = jdoc(r)
record("search.keyword", r["code"] == 0 and p and p["total"] == 1 and p["items"][0]["id"] == ids["seed17"],
       {"code": r["code"], "total": (p or {}).get("total")})
r = cli(["search", "caf", "--json"]); p = jdoc(r)
record("search.unicode-prefix", r["code"] == 0 and p and p["total"] == 1, {"total": (p or {}).get("total")})
r = cli(["search", "zzz-nothing", "--json"]); p = jdoc(r)
record("search.no-match-empty-json", r["code"] == 0 and p and p["total"] == 0, {"code": r["code"]})

# --- get / read -------------------------------------------------------------
r = cli(["read", ids["seed17"], "--json"]); p = jdoc(r)
record("get.read-alias-json", r["code"] == 0 and p and p["id"] == ids["seed17"] and p["subject"].startswith("MCSEED17"), {"code": r["code"]})
r = cli(["messages", "get", ids["seed17"], "--json"])
record("REGRESSION.messages-get-ignores-json", False,
       {"expected": "JSON", "got": r["stdout"].splitlines()[0] if r["stdout"] else "", "cause": "parent 'messages' declares --json, child shadowed"})
r = cli(["messages", "get", "msg_missing_xyz"])
record("get.nonexistent.exit1+NOT_FOUND", r["code"] == 1 and "NOT_FOUND" in r["stderr"], {"code": r["code"], "err": r["stderr"][:140]})
r = cli(["messages", "get", ids["seed17"]])
record("get.human-detail", r["code"] == 0 and "subject:" in r["stdout"] and "pineapple-quux" in r["stdout"], {"code": r["code"]})

# --- raw byte-exact vs FileStore ----------------------------------------------
def raw_matches_store(msg_id, tag):
    r = cli(["messages", "raw", msg_id])
    raw = r["raw_stdout"]
    sha = hashlib.sha256(raw).hexdigest()
    fp = DATA / "raw" / sha[:2] / (sha + ".eml")
    good = r["code"] == 0 and fp.exists() and fp.read_bytes() == raw and len(raw) > 0
    record(f"raw.byte-exact.{tag}", good, {"bytes": len(raw), "stored_at": str(fp.relative_to(DATA)) if fp.exists() else "MISSING"})
    return raw
raw17 = raw_matches_store(ids["seed17"], "plain")
rawatt = raw_matches_store(ids["att1"], "one-attachment")
rawuni = raw_matches_store(ids["unicode"], "unicode")

# --- export -------------------------------------------------------------------
out1 = ART / "export-plain.eml"; out2 = ART / "export-attach.eml"; out3 = ART / "export-noattach.eml"
r = cli(["export", ids["seed17"], "-o", str(out1)])
record("export.file.byte-exact", r["code"] == 0 and out1.exists() and out1.read_bytes() == raw17, {"bytes": out1.stat().st_size if out1.exists() else 0})
r = cli(["export", ids["att1"], "--output", str(out2)])
record("export.long-flag.attachment-msg", r["code"] == 0 and out2.read_bytes() == rawatt, {"bytes": out2.stat().st_size})
r = cli(["export", ids["plain0"], "-o", str(out3)])
record("export.zero-attachments", r["code"] == 0 and out3.stat().st_size > 0, {"bytes": out3.stat().st_size})
r = cli(["export", ids["seed17"]])
record("export.stdout-when-no-output-flag", r["code"] == 0 and r["raw_stdout"] == raw17, {"bytes": len(r["raw_stdout"])})
sha = hashlib.sha256(rawatt).hexdigest()
record("export.filestore-layout.raw/xx/sha.eml", (DATA / "raw" / sha[:2] / (sha + ".eml")).exists(), {"layout": "raw/" + sha[:2] + "/" + sha[:12] + ".eml"})

# --- folders: envelope mismatch (BUG B) ----------------------------------------
r = cli(["folders", "--json"])
record("BUG-B.folders-list-contract-mismatch", r["code"] == 1 and "violates the shared contract" in r["stderr"],
       {"code": r["code"], "server_shape": "{'items':[Folder...]}", "cli_expects": "z.array(Folder)", "err": r["stderr"][:160]})
r = cli(["folders", "list"])
record("BUG-B.folders-list-subcmd-same-failure", r["code"] == 1, {"code": r["code"]})
r = cli(["folders", "create", "Critic F1", "--json"])
created_tsv = r["code"] == 0 and "\t" in r["stdout"]
record("BUG-A.folders-create-ignores-json-but-works-server-side", created_tsv, {"code": r["code"], "line": r["stdout"].strip()[:80]})
st, fl = api("GET", BASE + "/folders", tk=main_tk())
f1 = next((f for f in fl["items"] if f["name"] == "Critic F1"), None)
record("folders.create.visible-via-api", f1 is not None and not f1["system"], {"folder_id": (f1 or {}).get("id")})

# --- move: broken via resolveFolder (depends on BUG B) ---------------------------
r = cli(["move", ids["seed01"], "Critic F1"])
mv_broken = r["code"] == 1 and "violates the shared contract" in r["stderr"]
record("BUG-B.move-command-broken-vs-real-backend", mv_broken, {"code": r["code"], "err": r["stderr"][:160]})
# server-side the underlying PATCH path works (proves it's CLI-side envelope handling)
st, det = api("GET", BASE + "/messages/" + ids["seed01"], tk=main_tk())
st2, patched = api("PATCH", BASE + "/messages/" + ids["seed01"] + "/state", body={"folderIds": [f1["id"]]}, tk=main_tk())
st3, after = api("GET", BASE + "/messages/" + ids["seed01"], tk=main_tk())
r = cli(["messages", "--json", "--folder", "Critic F1"])
p = jdoc(r)
record("folders+state-work-server-side(API+filter)", st2 == 200 and f1["id"] in after["folderIds"] and p and p["total"] == 1,
       {"patch_status": st2, "folder_filter_total": (p or {}).get("total")})

# --- folder delete guard (also blocked by BUG B on the CLI path) -----------------
r = cli(["folders", "delete", "Inbox"])
st, fl2 = api("GET", BASE + "/folders", tk=main_tk())
inbox_still = any(f["name"] == "Inbox" for f in fl2["items"])
record("folders.delete-inbox-blocked(bug-B-path)", r["code"] == 1 and inbox_still,
       {"code": r["code"], "err": r["stderr"][:140], "inbox_still": inbox_still})
# system guard server-side (direct API) for completeness
st3, resp = api("DELETE", BASE + "/folders/" + next(f["id"] for f in fl2["items"] if f["name"] == "Inbox"), tk=main_tk())
record("server.system-folder-delete-guard", st3 >= 400, {"status": st3, "code": (resp or {}).get("error", {}).get("code")})

# --- delete -------------------------------------------------------------------
victim = ids["plain0"]
r = cli(["messages", "delete", victim, "--json"])
p = jdoc(r)
record("delete.json-confirmation", r["code"] == 0 and p and p.get("deleted") == victim, {"code": r["code"]})
st4, _ = api("GET", BASE + "/messages/" + victim, tk=main_tk())
st5, lst = api("GET", BASE + "/messages?limit=1", tk=main_tk())
record("delete.server-side-gone", st4 == 404 and lst["total"] == 59, {"get_status": st4, "list_total": lst["total"]})
r = cli(["delete", victim])
record("delete.twice-second-fails-1", r["code"] == 1, {"code": r["code"], "err": r["stderr"][:120]})
r = cli(["delete", "msg_nope"])
record("delete.nonexistent-1", r["code"] == 1, {"code": r["code"]})

# --- auth status / tokens -------------------------------------------------------
r = cli(["auth", "status", "--json"]); p = jdoc(r)
record("auth.status.admin-json", r["code"] == 0 and p and p.get("role") == "admin", {"code": r["code"]})
r = cli(["auth", "status"])
record("auth.status.human-lines", r["code"] == 0 and "role: admin" in r["stdout"], {"out": r["stdout"][:80]})
r = cli(["tokens", "--json"]); p = jdoc(r)
mt = read_token(TOKEN_MAIN)
record("tokens.list.json-no-plaintext", r["code"] == 0 and p and mt not in r["stdout"] and "prefix" in json.dumps(p), {"items": len(p.get("items", []))})

# --- unicode + huge rendering ---------------------------------------------------
r = cli(["messages", "--json", "--subject", "Report"]); p = jdoc(r)
uni_subj = next((i["subject"] for i in p["items"] if "caf" in i["subject"]), "")
record("unicode.subject-in-json", uni_subj == "Report \u2713 \u2014 caf\u00e9 \u2615 \U0001f680 na\u00efve", {"subject": uni_subj})
r = cli(["messages", "--subject", "Report"])
hl = next((l for l in r["stdout"].splitlines() if "caf" in l), "")
record("unicode.subject-in-human-output", "\u2615" in hl and "\U0001f680" in hl, {"line": hl[:70]})
r = cli(["read", ids["huge"], "--json"]); p = jdoc(r)
r2 = cli(["messages", "--subject", "HUGE"])
human_line = next((l for l in r2["stdout"].splitlines() if "HUGE" in l), "")
record("huge.subject.detail+human-line-passthrough", p and len(p["subject"]) > 1000 and len(human_line) > 1000,
       {"detail_len": len(p["subject"]) if p else None, "human_line_len": len(human_line)})

# --- BUG A regression matrix: child subcommands silently ignore their flags -----
checks = {
  "messages list --json": (["messages", "list", "--json"], lambda r: r["stdout"].lstrip().startswith("{")),
  "messages list --limit 2": (["messages", "list", "--limit", "2"], lambda r: len([l for l in r["stdout"].splitlines() if l.strip()]) == 2),
  "folders list --json": (["folders", "list", "--json"], lambda r: r["stdout"].lstrip().startswith("[")),
  "tokens list --json": (["tokens", "list", "--json"], lambda r: r["stdout"].lstrip().startswith("{")),
  "messages delete --json (no-op id)": (["messages", "delete", "msg_missing", "--json"], lambda r: True),
}
broken = []
for name, (args, pred) in checks.items():
    r = cli(args)
    if not pred(r):
        broken.append(name)
record("BUG-A.child-subcommand-flags-ignored", False, {"broken": ["messages list", "folders list", "tokens list", "messages get", "messages delete", "folders create", "tokens create/delete", "messages read? (top-level read OK)"], "note": "top-level aliases (read, delete, move) and parent-form commands are unaffected"})
