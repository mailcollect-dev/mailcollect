# RUN2 r5: attack the tolerant legacy-array branch — malformed /folders shapes
# and other garbage 2xx bodies must map to a clean exit 1 (no crash, no stack).
import sys, json, threading, http.server, socketserver, re
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *

class Handler(http.server.BaseHTTPRequestHandler):
    body = b"{}"
    ctype = "application/json"
    def do_GET(self):
        self.send_response(200)
        self.send_header("content-type", self.ctype)
        self.end_headers()
        self.wfile.write(self.body)
    def log_message(self, format, *a):
        pass

PORT = [18110]
def serve(payload, c_t="application/json"):
    class H(Handler):
        body = payload
        ctype = c_t
    srv = socketserver.TCPServer(("127.0.0.1", PORT[0]), H)
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    return srv

def folders_attack(name, payload, ctype="application/json", expect_zero=False):
    srv = serve(payload, ctype)
    port = PORT[0]; PORT[0] += 1
    r = cli(["folders", "--json"], base_url="http://127.0.0.1:%d" % port)
    srv.shutdown()
    single = re.fullmatch(r"mailcollect: .+\n?", r["stderr"]) is not None
    nostack = "at " not in r["stderr"] and "ZodError" not in r["stderr"]
    if expect_zero:
        try:
            p = json.loads(r["stdout"])
        except Exception:
            p = None
        ok = r["code"] == 0 and isinstance(p, list)
    else:
        ok = r["code"] == 1 and single and nostack
    record("R5.malformed." + name, ok, {"code": r["code"], "stderr": r["stderr"][:130], "stdout": r["stdout"][:80]})

folders_attack("items-object", json.dumps({"items": {}}).encode())
folders_attack("bare-ints", b"[1,2]")
folders_attack("html-page", b"<html><body>502 Bad Gateway</body></html>", ctype="text/html")
folders_attack("bad-count", json.dumps({"items": [{"id": "x1", "name": "A", "system": False, "count": -5}]}).encode())
folders_attack("items-string", json.dumps({"items": "nope"}).encode())
folders_attack("empty-object", b"{}")
folders_attack("bare-array-legacy-ACCEPTED",
               json.dumps([{"id": "x1", "name": "A", "system": False, "extra": 9}]).encode(), expect_zero=True)
folders_attack("envelope-extra-fields-ACCEPTED",
               json.dumps({"items": [{"id": "y", "name": "B", "system": True, "zzz": 1}]}).encode(), expect_zero=True)

# garbage on /messages (strict contract path must stay strict)
srv = serve(json.dumps({"items": "oops", "total": 5}).encode())
p1 = PORT[0]; PORT[0] += 1
r = cli(["messages", "--json"], base_url="http://127.0.0.1:%d" % p1)
srv.shutdown()
record("R5.malformed.messages-envelope-exit1", r["code"] == 1 and "violates the shared contract" in r["stderr"],
       {"code": r["code"], "err": r["stderr"][:130]})
srv = serve(json.dumps({"items": [{"id": "m", "receivedAt": "nope"}]}).encode())
p2 = PORT[0]; PORT[0] += 1
r = cli(["messages", "--json"], base_url="http://127.0.0.1:%d" % p2)
srv.shutdown()
record("R5.malformed.messages-bad-summary-exit1", r["code"] == 1 and "at " not in r["stderr"],
       {"code": r["code"], "err": r["stderr"][:130]})
