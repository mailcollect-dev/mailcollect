# Step 7: after the backend is dead — network-down exit codes, and blackhole
# port (TCP accepts, never answers) to prove the 15s fetch timeout maps to exit 4.
import sys, json, threading, socket, time
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *

r = cli(["messages", "--json", "--limit", "1"])
record("netdown.messages.exit4", r["code"] == 4 and "Cannot reach server" in r["stderr"],
       {"code": r["code"], "err": r["stderr"][:120]})
r = cli(["auth", "status"])
record("netdown.auth-status.exit4", r["code"] == 4, {"code": r["code"]})
t0 = time.time()
r = cli(["wait", "--subject", "ANY", "--timeout", "10"])
el = time.time() - t0
record("netdown.wait.exit4-immediately", r["code"] == 4 and el < 8, {"code": r["code"], "secs": round(el, 1)})

# blackhole server: accept, never respond
srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(("127.0.0.1", 18099))
srv.listen(5)
stop = False
def accept_loop():
    conns = []
    while not stop:
        try:
            c, _ = srv.accept()
            conns.append(c)  # keep open, never reply
        except OSError:
            break
th = threading.Thread(target=accept_loop, daemon=True)
th.start()

t0 = time.time()
r = cli(["messages", "--json", "--limit", "1"], base_url="http://127.0.0.1:18099", timeout=60)
el = time.time() - t0
stop = True
try:
    srv.close()
except Exception:
    pass
record("timeout.blackhole-15s-exit4", r["code"] == 4 and 13 < el < 25,
       {"code": r["code"], "secs": round(el, 1), "err": r["stderr"][:140]})
