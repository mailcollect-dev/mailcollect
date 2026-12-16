# Step 4: wait (backlog-first, race, timeout, SIGINT) and watch (stream + SIGINT).
import sys, json, time, subprocess, signal
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *
from pathlib import Path

ids = json.loads((REPO / ".critic-cli" / "ids.json").read_text(encoding="utf-8"))

def base_env():
    env = dict(os.environ)
    env["MAILCOLLECT_URL"] = HTTP
    t = main_tk()
    if t:
        env["MAILCOLLECT_TOKEN"] = t
    return env

def spawn_cli(args):
    return subprocess.Popen([NODE, TSX, CLI_MAIN] + args, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, env=base_env(), cwd=str(REPO),
                            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)

# --- wait: backlog-first (3 queued) -------------------------------------------
t0 = time.time()
r = cli(["wait", "--subject", "WAITBATCH", "--json"])
el = time.time() - t0
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
got = p.get("id") if p else None
record("wait.backlog-first-immediate", r["code"] == 0 and el < 5 and p and p.get("subject", "").startswith("WAITBATCH-"),
       {"secs": round(el, 2), "returned_id": got, "expected_ids": [ids["wait3"], ids["wait2"], ids["wait1"]],
        "returned_subject": p.get("subject") if p else None})
# human mode: full message content on stdout
r = cli(["wait", "--subject", "WAITBATCH"])
record("wait.human-prints-detail", r["code"] == 0 and "subject:" in r["stdout"], {"head": r["stdout"].splitlines()[0] if r["stdout"] else ""})

# --- wait: race — message arrives DURING wait ----------------------------------
uniq = "RACESUBJ-7z"
proc = spawn_cli(["wait", "--subject", uniq, "--timeout", "25", "--json"])
time.sleep(3.0)
send_mail(uniq, "arrived during wait")
st = proc.wait(timeout=25)
outb = proc.stdout.read().decode("utf-8", "replace")
errb = proc.stderr.read().decode("utf-8", "replace")
try:
    hit = json.loads(outb.strip().splitlines()[-1])
except Exception:
    hit = None
nid = find_id(q=uniq)
record("wait.race.picks-up-arrival", st == 0 and hit and hit.get("id") == nid,
       {"exit": st, "got_id": (hit or {}).get("id"), "server_id": nid, "stderr": redact(errb)[:100]})

# --- wait: timeout --------------------------------------------------------------
r = cli(["wait", "--subject", "NOPE-never-sent-9", "--timeout", "2", "--json"])
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
record("wait.timeout.exit3+timedOut-json", r["code"] == 3 and p == {"timedOut": True} and "within 2s" in r["stderr"],
       {"code": r["code"], "stdout": r["stdout"].strip(), "stderr": r["stderr"].strip()})
# timeout 0 = backlog check only
t0 = time.time()
r = cli(["wait", "--subject", "NOPE-never-sent-9", "--timeout", "0", "--json"])
record("wait.timeout-0-instant-exit3", r["code"] == 3 and (time.time() - t0) < 6, {"code": r["code"], "secs": round(time.time() - t0, 2)})

# --- wait: SIGINT (SIGBREAK on Windows) during polling --------------------------
proc = spawn_cli(["wait", "--subject", "NEVER-ARRIVES-31", "--timeout", "30", "-q"])
time.sleep(2.5)
proc.send_signal(signal.CTRL_BREAK_EVENT)
st = proc.wait(timeout=20)
errb = proc.stderr.read().decode("utf-8", "replace")
record("wait.sigint.exit130-clean", st == 130, {"exit": st, "stderr": errb[:120]})

# --- wait: filters work ----------------------------------------------------------
r = cli(["wait", "--from", "seed@critic.test", "--subject", "WAITBATCH-2", "--json"])
p = None
try:
    p = json.loads(r["stdout"])
except Exception:
    pass
record("wait.filters", r["code"] == 0 and p and p.get("id") == ids["wait2"], {"code": r["code"], "id": (p or {}).get("id")})

# --- watch: primed baseline + live stream + SIGINT --------------------------------
proc = spawn_cli(["watch", "--subject", "WATCHME", "--json", "--interval", "600"])
time.sleep(2.5)  # startup + prime (no output expected while nothing new)
sent_ids = []
send_mail("WATCHME-alpha", "watch probe A")
time.sleep(1.6)
send_mail("WATCHME-beta", "watch probe B")
time.sleep(2.0)
proc.send_signal(signal.CTRL_BREAK_EVENT)
st = proc.wait(timeout=20)
outb = proc.stdout.read().decode("utf-8", "replace")
errb = proc.stderr.read().decode("utf-8", "replace")
lines = [l for l in outb.splitlines() if l.strip()]
docs = []
for l in lines:
    try:
        docs.append(json.loads(l))
    except Exception:
        pass
a_id, b_id = find_id(q="WATCHME-alpha"), find_id(q="WATCHME-beta")
order_ok = [d.get("id") for d in docs] == [a_id, b_id]
record("watch.streams-new-messages-in-order", st == 130 and len(docs) == 2 and order_ok,
       {"exit": st, "streamed": [d.get("subject") for d in docs], "expected": ["WATCHME-alpha", "WATCHME-beta"]})
record("watch.primed-backlog-not-replayed", len(docs) == 2, {"streamed_count": len(docs), "backlog_size": 59})
record("watch.stderr-status-chatter", "streaming new messages" in errb, {"stderr": errb[:80]})
# non-json watch line format
proc = spawn_cli(["watch", "--subject", "WATCHHUMAN", "--interval", "500"])
time.sleep(2.0)
send_mail("WATCHHUMAN-1", "human watch")
time.sleep(2.0)
proc.send_signal(signal.CTRL_BREAK_EVENT)
st = proc.wait(timeout=20)
outb = proc.stdout.read().decode("utf-8", "replace")
record("watch.human-summary-line", st == 130 and "\t" in outb and "WATCHHUMAN-1" in outb, {"line": outb.strip()[:80]})
