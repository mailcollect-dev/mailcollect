# Step 2b: top up to 60 msgs, map ids via /messages?subject= (FTS tokenizes hyphens).
import sys, time
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *

for i in range(49, 53):
    send_mail("MCSEED%02d baseline message" % i, "Body for seed %d. quark-%d." % (i, i))
time.sleep(1.2)
st, b = api("GET", BASE + "/messages?limit=1", tk=main_tk())
record("seed.smtp-all60", st == 200 and b["total"] == 60, {"http_total": b["total"]})

def by_subject(s):
    st, bb = api("GET", BASE + "/messages?limit=5&subject=" + urllib.parse.quote(s), tk=main_tk())
    return bb["items"][0]["id"] if bb["items"] else None

ids = {
    "seed17": by_subject("MCSEED17 baseline message"),
    "seed01": by_subject("MCSEED01 baseline message"),
    "unicode": by_subject("Report \u2713 \u2014 caf\u00e9 \u2615 \U0001f680 na\u00efve"),
    "att1": by_subject("MCSEED-attach1 one-attachment"),
    "att2": by_subject("MCSEED-attach2 two-attachments"),
    "wait1": by_subject("WAITBATCH-1"),
    "wait2": by_subject("WAITBATCH-2"),
    "wait3": by_subject("WAITBATCH-3"),
    "huge": by_subject("HUGE-" + "x" * 1100),
    "plain0": by_subject("MCSEED48 baseline message"),
}
Path(REPO / ".critic-cli" / "ids.json").write_text(json.dumps(ids), encoding="utf-8")
record("seed.ids-mapped", all(ids.values()), "all mapped" if all(ids.values()) else ids)
print("ids ok:", all(ids.values()))
