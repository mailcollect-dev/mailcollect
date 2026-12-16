# Step 6b: proper privilege test with a real non-admin user + empty --base-url
# via argv + token housekeeping.
import sys, json, subprocess
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *
from pathlib import Path

st, b = api("POST", BASE + "/auth/login", body={"email": ADMIN_MAIL, "password": ADMIN_PW})
jwt = b["accessToken"]

# create a plain user (admin API) and login as them
st, u = api("POST", BASE + "/admin/users", body={"email": "pleb@critic.test", "password": "pleb-Pw-12345", "name": "Pleb"}, tk=jwt)
if st >= 400:
    # try alternate creation route shape
    st, u = api("POST", BASE + "/admin/users", body={"email": "pleb2@critic.test", "password": "pleb-Pw-12345"}, tk=jwt)
st2, ub = api("POST", BASE + "/auth/login", body={"email": u.get("email", "pleb@critic.test") if isinstance(u, dict) else "pleb@critic.test", "password": "pleb-Pw-12345"})
pleb_jwt = (ub or {}).get("accessToken")
st3, tb = api("POST", BASE + "/auth/tokens", body={"label": "pleb", "scopes": "user"}, tk=pleb_jwt)
pleb_tok = (tb or {}).get("token")
r = cli(["tokens", "create", "escalate2", "--scopes", "admin"], tk=pleb_tok)
record("auth.pleb-user-token-cannot-mint-admin-token", pleb_tok and r["code"] in (1, 4) and "FORBIDDEN" in r["stderr"],
       {"pleb_user_status": st, "pleb_login": st2, "mint_status": st3, "escalate_code": r["code"], "err": r["stderr"][:120]})
# pleb must not see admin-only data via CLI (tokens list is per-user, but auth status should work)
r = cli(["auth", "status", "--json"], tk=pleb_tok)
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
record("auth.pleb-token-authenticates-as-user", r["code"] == 0 and p and p.get("role") == "user", {"role": (p or {}).get("role")})

# revoke pleb token + leftovers ('escalate', duplicate 'critic-main')
st4, lst = api("GET", BASE + "/auth/tokens", tk=jwt)
main_tok = Path(TOKEN_MAIN).read_text(encoding="utf-8").strip()
kept = 0
revoked = []
for it in lst["items"]:
    if it.get("revokedAt"):
        continue
    keep = it["label"] == "critic-main" and it["prefix"] == main_tok[:11] and kept == 0
    if keep:
        kept += 1
        continue
    rr = cli(["tokens", "delete", it["id"]])
    if rr["code"] == 0:
        revoked.append(it["label"])
st5, lst2 = api("GET", BASE + "/auth/tokens", tk=jwt)
active = [(it["label"], it["prefix"]) for it in lst2["items"] if not it.get("revokedAt")]
record("auth.housekeeping-only-main-token-active", kept == 1 and len(active) == 1 and active[0][0] == "critic-main",
       {"revoked_now": revoked, "active": active})

# --base-url "" passed literally on argv -> USAGE 2
e = dict(os.environ)
e.pop("MAILCOLLECT_URL", None)
e.pop("MAILCOLLECT_BASE_URL", None)
e.pop("MAILCOLLECT_TOKEN", None)
p = subprocess.run([NODE, TSX, CLI_MAIN, "--base-url", "", "messages"], capture_output=True, env=e, cwd=str(REPO), timeout=60)
record("usage.empty-base-url-argv-exit2", p.returncode == 2, {"code": p.returncode, "err": p.stderr.decode(errors="replace")[:100]})
p = subprocess.run([NODE, TSX, CLI_MAIN, "--base-url", "not a url!!", "messages"], capture_output=True, env=e, cwd=str(REPO), timeout=60)
record("usage.garbage-base-url-exit2-or-4", p.returncode in (2, 4), {"code": p.returncode, "err": p.stderr.decode(errors="replace")[:100]})

# re-verify the --q 301 exit-5 bug deterministically (twice)
codes = []
for _ in range(2):
    r = cli(["messages", "--json", "--q", "z" * 301])
    codes.append(r["code"])
record("BUG-C.messages-q-over-300-exit5-zod-dump", codes == [5, 5], {"codes": codes, "note": "raw zod issues printed to stderr; contract wants 2"})
