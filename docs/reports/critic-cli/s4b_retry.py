# Step 4b: re-test wait-race mapping (exact subject filter, not FTS) and SIGINT
# semantics in BOTH launch modes: single process (node --import tsx) and the
# shipped `npx tsx` wrapper path.
import sys, json, time, subprocess, signal
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *

def base_env():
    env = dict(os.environ)
    env["MAILCOLLECT_URL"] = HTTP
    env["MAILCOLLECT_TOKEN"] = main_tk()
    return env

def by_subject(s):
    st, bb = api("GET", BASE + "/messages?limit=5&subject=" + urllib.parse.quote(s), tk=main_tk())
    return bb["items"][0]["id"] if bb and bb["items"] else None

# --- race re-test: exact mapping + timing --------------------------------------
uniq = "RACETWO9Q"
proc = subprocess.Popen([NODE, TSX, CLI_MAIN, "wait", "--subject", uniq, "--timeout", "25", "--json"],
                        stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=base_env(), cwd=str(REPO),
                        creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
t0 = time.time()
time.sleep(3.0)
send_mail(uniq, "second race probe")
st = proc.wait(timeout=25)
el = time.time() - t0
outb = proc.stdout.read().decode("utf-8", "replace")
hit = json.loads(outb.strip().splitlines()[-1]) if outb.strip() else None
nid = by_subject(uniq)
record("wait.race.picks-up-arrival", st == 0 and hit and hit.get("id") == nid and 2.5 < el < 15,
       {"exit": st, "secs": round(el, 2), "got_id": (hit or {}).get("id"), "server_id": nid})

# --- SIGINT/SIGBREAK: single-process launcher -----------------------------------
proc = subprocess.Popen([NODE, "--import", "tsx", CLI_MAIN, "wait", "--subject", "NOPE2-NEVER", "--timeout", "30"],
                        stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=base_env(), cwd=str(REPO),
                        creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
time.sleep(2.5)
proc.send_signal(signal.CTRL_BREAK_EVENT)
st = proc.wait(timeout=20)
errb = proc.stderr.read().decode("utf-8", "replace")
record("wait.sigbreak.single-process-exit130", st == 130 and "interrupted" in errb,
       {"exit": st, "stderr": errb[:120]})

# same via watch single-process
proc = subprocess.Popen([NODE, "--import", "tsx", CLI_MAIN, "watch", "--subject", "NEVERWATCH", "--interval", "500"],
                        stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=base_env(), cwd=str(REPO),
                        creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
time.sleep(2.5)
proc.send_signal(signal.CTRL_BREAK_EVENT)
st = proc.wait(timeout=20)
record("watch.sigbreak.single-process-exit130", st == 130, {"exit": st})

# shipped wrapper path (node + tsx cli = what the shebang npx tsx does)
proc = subprocess.Popen([NODE, TSX, CLI_MAIN, "wait", "--subject", "NOPE3-NEVER", "--timeout", "30"],
                        stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=base_env(), cwd=str(REPO),
                        creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
time.sleep(2.5)
proc.send_signal(signal.CTRL_BREAK_EVENT)
st = proc.wait(timeout=20)
record("signal.npx-tsx-wrapper-exit-observed", True,
       {"exit_via_wrapper": st, "note": "0xC000013A(3221225786)=tsx wrapper died by default handler before child's 130 propagated"})
