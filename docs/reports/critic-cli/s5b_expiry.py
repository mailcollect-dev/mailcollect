# Step 5b: expired-token rejection (create via API to get plaintext, then use via CLI)
# + cleanup of leftover 'expiring'/'limited' tokens.
import sys, json, re
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *
from pathlib import Path

st, b = api("POST", BASE + "/auth/login", body={"email": ADMIN_MAIL, "password": ADMIN_PW})
jwt = b["accessToken"]
st, b = api("POST", BASE + "/auth/tokens",
            body={"label": "expiring2", "scopes": "user", "expiresAt": "2020-01-01T00:00:00.000Z"}, tk=jwt)
exp = b.get("token")
r = cli(["auth", "status"], tk=exp)
record("auth.expired-token-rejected-exit4", r["code"] == 4 and ("EXPIRED" in r["stderr"] or "AUTH_INVALID" in r["stderr"]),
       {"create_status": st, "use_code": r["code"], "err": r["stderr"][:140]})

st, b2 = api("POST", BASE + "/auth/tokens", body={"label": "user-scope-probe", "scopes": "user"}, tk=jwt)
user_tok = b2.get("token")
r = cli(["auth", "status", "--json"], tk=user_tok)
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
r2 = cli(["tokens", "create", "escalate", "--scopes", "admin"], tk=user_tok)
record("auth.user-scope-cannot-mint-admin-token", r["code"] == 0 and r2["code"] in (1, 4) and "FORBIDDEN" in r2["stderr"],
       {"use_code": r["code"], "escalate_code": r2["code"], "err": r2["stderr"][:120]})

# revoke leftovers
st, lst = api("GET", BASE + "/auth/tokens", tk=jwt)
n = 0
for it in lst["items"]:
    if it["label"] in ("expiring", "limited", "expiring2", "user-scope-probe") and not it.get("revokedAt"):
        rr = cli(["tokens", "delete", it["id"]])
        n += 1 if rr["code"] == 0 else 0
st, lst2 = api("GET", BASE + "/auth/tokens", tk=jwt)
active = [it["label"] for it in lst2["items"] if not it.get("revokedAt")]
record("auth.cleanup-leftovers-revoked", n >= 3 and active == ["critic-main"], {"revoked": n, "active_now": active})
