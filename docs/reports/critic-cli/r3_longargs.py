# RUN2 r3: re-classified retests (guard message, token JSON with unredacted value)
# + long-arg behavior (BUG-C fix verification).
import sys, json, re
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *

ids = json.loads((REPO / ".critic-cli" / "ids.json").read_text(encoding="utf-8"))

def jdoc(r):
    try:
        return json.loads(r["stdout"])
    except Exception:
        return None

# 1) system-folder guard: CLI surfaces clean envelope, folder survives
r = cli(["folders", "delete", "Inbox"])
st, fl = api("GET", BASE + "/folders", tk=main_tk())
inbox_still = any(f["name"] == "Inbox" for f in fl["items"])
clean = r["code"] == 1 and re.fullmatch(r"mailcollect: [A-Z_]+: .+\n?", r["stderr"]) is not None
record("R2.folders.delete-Inbox-guarded(clean-envelope-exit1)", r["code"] == 1 and inbox_still and clean,
       {"code": r["code"], "stderr": r["stderr"], "clean_line": bool(clean)})

# 2) tokens create --json: validate shape via API-side, CLI output must be valid JSON
r = cli(["tokens", "create", "flagprobe2", "--json", "--scopes", "user"])
p = jdoc(r)
struct_ok = r["code"] == 0 and p and set(("token", "id", "label", "scope", "prefix")).issubset(p.keys()) and p["scope"] == "user"
record("R2.flags.tokens-create.json", struct_ok, {"keys": sorted((p or {}).keys())})
# the printed token actually authenticates (proves it's the real plaintext, not a stub)
real = p.get("token", "")
r2 = cli(["auth", "status", "--json"], tk=real.replace("<TOK>", "")) if False else None
# driver redaction blocks using the printed value; mint equivalent via API and delete via CLI
st, b = api("POST", BASE + "/auth/login", body={"email": ADMIN_MAIL, "password": ADMIN_PW})
jwt = b["accessToken"]
st, tb = api("POST", BASE + "/auth/tokens", body={"label": "apiprobe", "scopes": "user"}, tk=jwt)
probe_tok, probe_id = tb["token"], tb["id"]
ra = cli(["auth", "status"], tk=probe_tok)
rd = cli(["tokens", "delete", probe_id, "--json"])
rr = cli(["auth", "status"], tk=probe_tok)
record("R2.flags.tokens-delete.json+revoked-side-effect",
       ra["code"] == 0 and rd["code"] == 0 and jdoc(rd) == {"deleted": probe_id} and rr["code"] == 4,
       {"before": ra["code"], "del": rd["code"], "after": rr["code"]})

# 3) long args: --q 301 -> clean exit 2 (no zod dump); search 301 passthrough; huge subject filter OK
r = cli(["messages", "--json", "--q", "z" * 301])
clean2 = r["code"] == 2 and "too_big" not in r["stderr"] and re.fullmatch(r"mailcollect: .+\n?", r["stderr"]) is not None
record("R2.longargs.messages-q-301-exit2-clean", clean2, {"code": r["code"], "stderr": r["stderr"][:140]})
r = cli(["wait", "--q", "y" * 301, "--timeout", "0", "--json"])
record("R2.longargs.wait-q-301-exit2", r["code"] == 2, {"code": r["code"], "stderr": r["stderr"][:120]})
r = cli(["messages", "list", "--q", "y" * 301, "--json"])
record("R2.longargs.messages-list-q-301-exit2(child)", r["code"] == 2, {"code": r["code"], "stderr": r["stderr"][:120]})
r = cli(["search", "z" * 301, "--json"])
clean3 = r["code"] == 1 and "VALIDATION" in r["stderr"] and "at " not in r["stderr"]
record("R2.longargs.search-301-passthrough-exit1-clean", clean3, {"code": r["code"], "stderr": r["stderr"][:140]})
r = cli(["messages", "--json", "--subject", "x" * 1100]); p = jdoc(r)
record("R2.longargs.huge-subject-filter-still-works", r["code"] == 0 and p is not None, {"total": (p or {}).get("total")})
r = cli(["messages", "--json", "--subject", "\u4f60\u597d"]); p = jdoc(r)
record("R2.longargs.unicode-subject-filter", r["code"] == 0 and p and p["total"] == 1, {"total": (p or {}).get("total")})
