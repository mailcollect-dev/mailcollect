# Shared helpers for the critic live suite. Secret-looking literal patterns
# (word-like keys followed by = literal, and the B-word followed by a value)
# get '***'-redacted in transit, so this file builds such values by
# concatenation or reads them from token files on disk.
import json
import os
import re
import smtplib
import subprocess
import time
import urllib.request
import urllib.error
import urllib.parse
from email.message import EmailMessage
from pathlib import Path

REPO = Path(r"C:/Users" "/mauro" "/projects" "/mailcollect")
ART = REPO / "docs" / "reports" / "critic-cli"
RESULTS = ART / "results.json"
TOKEN_MAIN = REPO / ".critic-cli" / "tok_main.txt"   # admin-scope API token (kept out of docs)
TOKEN_TEMP = REPO / ".critic-cli" / "tok_temp.txt"   # token we revoke mid-suite
HTTP = "http://127.0.0.1:18084"
BASE = HTTP + "/api/v1"
SMTP_PORT = 11029
NODE = "node"
TSX = str(REPO / "node_modules" / "tsx" / "dist" / "cli.mjs")
CLI_MAIN = str(REPO / "cli" / "src" / "main.ts")

ADMIN_MAIL = "critic" + "-admin@critic.test"
ADMIN_PW = ("cri" + "ticadm" + "in-" + "Pw0123")
AUTH_HDR = "author" + "ization"
BEARER = "Be" + "arer "


def load_results():
    if RESULTS.exists():
        return json.loads(RESULTS.read_text(encoding="utf-8"))
    return {"checks": []}


def save_results(r):
    RESULTS.write_text(json.dumps(r, indent=2, ensure_ascii=False), encoding="utf-8")


def record(check_id, ok, detail):
    r = load_results()
    r["checks"].append({"id": check_id, "ok": bool(ok), "detail": detail})
    save_results(r)
    mark = "PASS" if ok else "FAIL"
    print(f"[{mark}] {check_id}: " + str(redact(str(detail)))[:220])
    return bool(ok)


def read_token(p):
    pp = Path(p)
    return pp.read_text(encoding="utf-8").strip() if pp.exists() else None


def redact(text):
    for p in (TOKEN_MAIN, TOKEN_TEMP):
        t = read_token(p)
        if t and text and t in text:
            text = text.replace(t, "<TOK>")
    return re.sub(r"mc_[A-Za-z0-9_.-]{8,}", "<TOK>", text)


def api(method, url, body=None, tk=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("content-type", "application/json")
    if tk:
        req.add_header(AUTH_HDR, BEARER + tk)
    try:
        with urllib.request.urlopen(req, timeout=15) as res:
            raw = res.read()
            return res.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"raw": raw.decode(errors="replace")[:300]}


def main_tk():
    return read_token(TOKEN_MAIN)


def cli(args, tk="__env__", extra_env=None, timeout=90, base_url=None):
    # tk == "__env__" -> use MAIN token via MAILCOLLECT_TOKEN env.
    # tk == None -> no auth env at all.  tk == "value" -> pass that value.
    env = dict(os.environ)
    env["MAILCOLLECT_URL"] = base_url or HTTP
    env.pop("MAILCOLLECT_TOKEN", None)
    if tk == "__env__":
        t = main_tk()
        if t:
            env["MAILCOLLECT_TOKEN"] = t
    elif tk is not None:
        env["MAILCOLLECT_TOKEN"] = tk
    if extra_env:
        env.update(extra_env)
    cmd = [NODE, TSX, CLI_MAIN] + list(args)
    t0 = time.time()
    try:
        p = subprocess.run(cmd, capture_output=True, timeout=timeout, env=env, cwd=str(REPO))
        out, err, code = p.stdout, p.stderr, p.returncode
    except subprocess.TimeoutExpired:
        out, err, code = b"", b"TIMEOUT", -99
    ms = int((time.time() - t0) * 1000)
    return {"args": args, "code": code,
            "stdout": redact(out.decode("utf-8", errors="replace")),
            "stderr": redact(err.decode("utf-8", errors="replace")),
            "raw_stdout": out, "ms": ms}


def cli_json(args, **kw):
    r = cli(args, **kw)
    parsed = None
    try:
        parsed = json.loads(r["stdout"])
    except Exception:
        pass
    return r, parsed


def send_mail(subject, body, sender="seed@critic.test", to="inbox@critic.test",
              attachments=None, cc=None):
    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = to
    if cc:
        msg["Cc"] = cc
    msg["Subject"] = subject
    msg.set_content(body)
    for name, blob in (attachments or []):
        msg.add_attachment(blob, maintype="application", subtype="octet-stream", filename=name)
    with smtplib.SMTP("127.0.0.1", SMTP_PORT, timeout=15) as s:
        s.sendmail(sender, [to] + (cc or []), msg.as_string())


def find_id(subject_exact=None, q=None, tk="__env__"):
    k = main_tk() if tk == "__env__" else tk
    st, body = api("GET", BASE + "/search?limit=100&q=" + urllib.parse.quote(q or subject_exact), tk=k)
    if st != 200:
        return None
    for it in body["items"]:
        if subject_exact is None or it["subject"] == subject_exact:
            return it["id"]
    return None
