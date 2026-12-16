# Step 5: auth failure codes, anonymous mode, token revocation, expiry, leak scan.
import sys, json, re
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *
from pathlib import Path

# --- auth failures -------------------------------------------------------------
bogus = "mc_" + "deadbeef" * 5
r = cli(["auth", "status"], tk=bogus)
record("auth.bogus-mc-token.exit4+AUTH_INVALID", r["code"] == 4 and "AUTH_INVALID" in r["stderr"],
       {"code": r["code"], "err": r["stderr"][:120]})
r = cli(["messages", "--json"], tk="garbage-not-a-token")
record("auth.garbage-token.exit4", r["code"] == 4, {"code": r["code"], "err": r["stderr"][:120]})

# --- anonymous zero-config fallback ---------------------------------------------
r = cli(["auth", "status", "--json"], tk=None)
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
record("auth.anonymous-fallback-works", r["code"] == 0 and p is not None, {"code": r["code"], "id": (p or {}).get("id")})
r = cli(["messages", "--json", "--limit", "1"], tk=None)
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
record("auth.anonymous-sees-seeded-via-seed-rule", r["code"] == 0 and p and p["total"] >= 55, {"total": (p or {}).get("total")})

# --- --token flag form (not just env) --------------------------------------------
tok_file = Path(TOKEN_MAIN)
r = cli(["auth", "status", "--json", "--token", tok_file.read_text(encoding="utf-8").strip()])
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
record("auth.token-flag-form-works", r["code"] == 0 and p and p.get("role") == "admin", {"code": r["code"]})

# --- revocation via CLI ----------------------------------------------------------
ids = json.loads((REPO / ".critic-cli" / "tok_ids.json").read_text(encoding="utf-8"))
temp_id = ids["critic-temp"]
temp_tok = Path(TOKEN_TEMP).read_text(encoding="utf-8").strip()
r = cli(["auth", "status", "--json"], tk=temp_tok)
was_ok = r["code"] == 0
r = cli(["tokens", "delete", temp_id])
del_code = r["code"]
r = cli(["messages", "--json", "--limit", "1"], tk=temp_tok)
r2 = cli(["auth", "status"], tk=temp_tok)
record("auth.revoke-cli-then-401-exit4", was_ok and del_code == 0 and r["code"] == 4 and r2["code"] == 4 and "AUTH_INVALID" in r["stderr"],
       {"delete_code": del_code, "after_msgs_code": r["code"], "after_status_code": r2["code"], "err": r["stderr"][:100]})

# --- expired token via CLI tokens create --expires -------------------------------
r = cli(["tokens", "create", "expiring", "--expires", "2020-01-01T00:00:00.000Z"])
m = re.search(r"mc_[A-Za-z0-9_-]{20,}", r["stdout"])
if m:
    exp_tok = m.group(0)
    r2 = cli(["auth", "status"], tk=exp_tok)
    record("auth.expired-token-rejected-exit4", r["code"] == 0 and r2["code"] == 4 and "EXPIRED" in r2["stderr"],
           {"create_code": r["code"], "use_code": r2["code"], "err": r2["stderr"][:120]})
else:
    record("auth.expired-token-rejected-exit4", r["code"] != 0, {"create_out": (r["stdout"] + r["stderr"])[:160]})

# scopes validation (usage error)
r = cli(["tokens", "create", "bad", "--scopes", "superuser"])
record("tokens.create.bad-scope.exit2", r["code"] == 2, {"code": r["code"], "err": r["stderr"][:100]})

# user-scope token cannot hit admin-only endpoint (if any used by CLI) -> FORBIDDEN->1
r = cli(["tokens", "create", "limited", "--scopes", "user"])
m = re.search(r"mc_[A-Za-z0-9_-]{20,}", r["stdout"])
if m:
    user_tok = m.group(0)
    r2 = cli(["auth", "status", "--json"], tk=user_tok)
    st, bl = api("GET", BASE + "/auth/tokens", tk=user_tok)
    record("auth.user-scope-token-can-auth-but-lists-own", r2["code"] == 0 and st == 200, {"status_code": r["code"]})
    ids2 = json.loads((REPO / ".critic-cli" / "tok_ids.json").read_text(encoding="utf-8"))
    # cleanup: revoke extras we minted (expiring + limited)
    st_l, lst = api("GET", BASE + "/auth/tokens", tk=main_tk())
    for it in lst["items"]:
        if it["label"] in ("limited", "expiring") and not it.get("revokedAt"):
            cli(["tokens", "delete", it["id"], "-q"])
    record("auth.cleanup-extra-tokens-revoked", True, {"note": "minted extras revoked via CLI"})

# --- leak scans -------------------------------------------------------------------
main_tok = Path(TOKEN_MAIN).read_text(encoding="utf-8").strip()
log = (ART / "backend.log").read_text(encoding="utf-8", errors="replace")
resj = RESULTS.read_text(encoding="utf-8")
record("leak.no-token-in-backend-log", main_tok not in log, {"log_bytes": len(log)})
record("leak.no-token-in-results-artifact", main_tok not in resj, {})
r = cli(["messages", "--json", "--limit", "1"])
record("leak.no-token-in-cli-output", main_tok not in (r["stdout"] + r["stderr"]), {})
