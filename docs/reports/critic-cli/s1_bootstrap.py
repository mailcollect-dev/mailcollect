# Step 1: bootstrap admin via setup wizard, login for JWT, mint two API tokens
# (main + temp-for-revocation). Token plaintext is written only to token files.
import sys, json
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *

# duplicate create-admin attempt (bootstrap wizard closes after first admin)
st, b = api("POST", BASE + "/auth/create-admin",
            body={"email": ADMIN_MAIL, "password": ADMIN_PW, "name": "Critic Admin"})
record("boot.create-admin", st == 201, {"status": st})
st2, b2 = api("POST", BASE + "/auth/create-admin",
              body={"email": "second@critic.test", "password": "another-Pw-123"})
record("boot.create-admin.duplicate-rejected", st2 in (403, 409, 401, 422), {"status": st2, "body": b2})

st, b = api("POST", BASE + "/auth/login", body={"email": ADMIN_MAIL, "password": ADMIN_PW})
record("boot.login-jwt", st == 200 and "accessToken" in (b or {}), {"status": st})
jwt = (b or {}).get("accessToken", "")
# duplicate login attempt
st_d, bd = api("POST", BASE + "/auth/login", body={"email": ADMIN_MAIL, "password": ADMIN_PW})
record("boot.login-duplicate-ok", st_d == 200, {"status": st_d})

st, b = api("POST", BASE + "/auth/tokens", body={"label": "critic-main", "scopes": "admin"}, tk=jwt)
tok = (b or {}).get("token") or (b or {}).get("plaintext") or (b or {}).get("value")
if not tok and isinstance(b, dict):
    for v in b.values():
        if isinstance(v, str) and v.startswith("mc_"):
            tok = v
if tok:
    TOKEN_MAIN.parent.mkdir(exist_ok=True)
    Path(TOKEN_MAIN).write_text(tok, encoding="utf-8")
record("boot.token-main", bool(tok), {"status": st, "keys": sorted((b or {}).keys())})

st, b = api("POST", BASE + "/auth/tokens", body={"label": "critic-main", "scopes": "admin"}, tk=jwt)
tok2 = None
if isinstance(b, dict):
    for v in b.values():
        if isinstance(v, str) and v.startswith("mc_"):
            tok2 = v
if tok2:
    Path(TOKEN_TEMP).write_text(tok2, encoding="utf-8")
record("boot.token-dup-label-both-created", bool(tok2), {"status": st})

# does the token list leak plaintext tokens?
st, b = api("GET", BASE + "/auth/tokens", tk=jwt)
leak = False
if isinstance(b, (list, dict)):
    s = json.dumps(b)
    for t in (Path(TOKEN_MAIN).read_text() if Path(TOKEN_MAIN).exists() else "",
              Path(TOKEN_TEMP).read_text() if Path(TOKEN_TEMP).exists() else ""):
        if t and t in s:
            leak = True
record("boot.token-list-no-plaintext-leak", (not leak) and st == 200, {"status": st, "leak": leak})
print("bootstrap done; token files written:", TOKEN_MAIN.exists(), TOKEN_TEMP.exists())
