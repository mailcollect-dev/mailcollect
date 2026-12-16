# Step 2: seed 60 messages via SMTP (unicode, huge subject, attachments, wait batch).
import sys
sys.path.insert(0, r"C:/Users/mauro/projects/mailcollect/docs/reports/critic-cli")
from driver_lib import *
import time

sent = []
try:
    for i in range(1, 49):
        body_word = "pineapple-quux" if i == 17 else f"quark-{i}"
        send_mail(f"MCSEED{i:02d} baseline message",
                  f"Body for seed {i}. The keyword is {body_word}. " + ("filler " * 30))
        sent.append(i)
    send_mail("Report \u2713 \u2014 caf\u00e9 \u2615 \U0001f680 na\u00efve", "unicode probe body caf\u00e9")
    send_mail("Ci\u4f60\u597d\u30e1\u30fc\u30eb\u4e2d\u6587\u30c6\u30b9\u30c8\u2705", "cjk probe body")
    send_mail("HUGE-" + "x" * 1100, "huge subject probe")
    send_mail("MCSEED-attach1 one-attachment", "has one file",
              attachments=[("payloadA.bin", b"\x00\x01\x02binary-A" * 40)])
    send_mail("MCSEED-attach2 two-attachments", "has two files",
              attachments=[("p1.bin", b"one" * 100), ("p2.bin", b"two" * 100)])
    for j in range(1, 4):
        send_mail(f"WAITBATCH-{j}", f"wait backlog message {j}")
        time.sleep(0.35)  # distinct receivedAt ordering
except Exception as e:
    record("seed.smtp-all60", False, {"sent_so_far": len(sent), "err": str(e)[:300]})
    raise SystemExit(1)

time.sleep(1.5)  # let ingestion settle
st, b = api("GET", BASE + "/messages?limit=1", tk=main_tk())
total = b.get("total") if st == 200 else None
record("seed.smtp-all60", st == 200 and total == 60, {"http_total": total})
ids = {}
for subj in ("MCSEED17 baseline message",):
    ids["seed17"] = find_id(q="pineapple-quux")
ids["unicode"] = find_id(q="caf\u00e9")
ids["huge"] = find_id(q="HUGE-xxxxx")
ids["att1"] = find_id(q="MCSEED-attach1")
ids["att2"] = find_id(q="MCSEED-attach2")
ids["wait1"] = find_id(q="WAITBATCH-1")
ids["wait2"] = find_id(q="WAITBATCH-2")
ids["wait3"] = find_id(q="WAITBATCH-3")
ids["seed01"] = find_id(q="MCSEED01")
Path(REPO / ".critic-cli" / "ids.json").write_text(json.dumps(ids), encoding="utf-8")
record("seed.ids-mapped", all(ids.values()), ids if not all(ids.values()) else "all mapped")
print("done", total, list(ids.keys()))
