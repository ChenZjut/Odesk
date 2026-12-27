"""Offline invariants for native replay and the 02C-v1 exports."""
import csv
import hashlib
import json
from io import StringIO
from pathlib import Path
import re
import subprocess
from measurements import HEADERS, report, save

ROOT = Path(__file__).resolve().parents[2]


def require(ok, why):
    if not ok:
        raise RuntimeError("03C: " + why)


def rows(data):
    return list(csv.DictReader(StringIO(data.decode("utf-8"))))


def verify(binary, out):
    def capture():
        return subprocess.check_output([str(binary), "--events"], timeout=20).replace(b"\r\n", b"\n")

    raw = capture()
    require(raw == capture(), "non-deterministic capture")
    documents = report(raw)
    lines = raw.splitlines()
    require(report(b"\n".join(lines[::-1] + lines[::3])) == documents, "reorder or duplicate")
    template = (ROOT / "docs/testing/acceptance-1.0.md").read_text(encoding="utf-8")
    require(list(HEADERS.values()) == re.findall(r"^```csv\n([^\n]+)", template, re.M),
            "02C header drift")
    batch = json.loads(documents["batch.json"])
    stages = batch["stages"]
    totals = batch["totals"]
    require(totals == dict(roots=14, admissions=11, resumes=1, recoveries=2, first_operations=4,
                           first_feedback=3, events=144, samples=10, incomplete=0), "counters")
    runs = {r["run"]: r for r in rows(documents["runs.csv"])}
    require(len(runs) == 14 and all(r["verdict"] == "通过" for r in runs.values()), "verdict")
    require(stages["C1-1"]["admissions"] == 0 and stages["C3-1"]["admissions"] == 1 and
            stages["C3-1"]["outstanding"] == 0 and stages["C3-1"]["disconnect"] == "cancelled",
            "old callbacks changed resource accounting")
    require(stages["C1-2"]["frame_ms"] == "300.000" and stages["C1-2"]["decode_ms"] == "NA",
            "B01 fabricated decoder timing")
    main = stages["C5-1"]
    for k, value in dict(signaling="80.000", media="30.250", decode="5.250", render="4.500",
                         frame="120.000", control="123.000", ack_received="1.300", ack_accepted="4.200",
                         ack_completed="6.500", feedback="23.750").items():
        require(main[k + "_ms"] == value, k)
    require(main["ignored"] == 2 and main["disconnect"] == "remote_close", "duplicate callback")
    require(stages["C6-1"]["media_ms"] == "36.000" and stages["C7-1"]["media_ms"] == "26.000"
            and stages["C6-1"]["recover_data_ms"] == "51.000"
            and stages["C7-1"]["recover_frame_ms"] == "53.000", "cross-generation stage timing")
    require(stages["C6-1"]["admissions"] == 1 and stages["C6-1"]["resumes"] == 1 and
            stages["C7-1"]["admissions"] == 2 and runs["C7-1"]["retries"] == "1" and
            all(runs[case]["recover_ms"] == "76.750" for case in ("C6-1", "C7-1")), "recovery split")
    require(runs["C8-1"]["reason"] == "notice_failed" and runs["C9-1"]["reason"] == "transport_failed"
            and runs["C10-1"]["feedback_ms"] == "NA" and "ack_unknown_ms" in stages["C10-1"],
            "failure diagnostics")

    events = rows(documents["events.csv"])
    calls = [e for e in events if e["run"] == "C5-1"]
    operations = {e["Q"] for e in calls if e["event"] in ("input_sent", "clip_write", "file_block")}
    require(len(operations) == 3 and all(e["Q"] in operations for e in calls if e["event"].startswith("ack_"))
            and sum(e["event"] == "ack_rejected" and e["reason"] == "denied" for e in calls) == 2,
            "operation scope and receipts")
    require(any(e["parent_A"] == e["root_A"] and e["A"] != e["root_A"] for e in events), "child lineage")
    early, late = [s for s in rows(documents["seconds.csv"]) if s["run"] == "C5-1"]
    require(early["second"] == "0" and late["second"] == "1" and early["R"] != late["R"] and
            early["queue_B"] == "2048" and early["presented"] == "2" and early["grant_bps"] == "950000"
            and late["presented"] == "NA" and late["queue_B"] == "0", "seconds, scope, missing vs zero")

    # Retain the attempt when evidence goes missing. An ACK alone cannot prove feedback.
    lost = b"\n".join(line for line in lines if not (line.startswith(b"5,") and b",feedback," in line))
    incomplete = report(lost)
    affected = next(r for r in rows(incomplete["runs.csv"]) if r["run"] == "C5-1")
    require(affected["verdict"] == "缺测" and affected["feedback_ms"] == "NA", "missing event")
    bad = [raw + lines[0].replace(b",none,", b",timeout,"),
           raw.replace(b",attempt,", b",=unsafe,"),
           raw.replace(b",none,", b",/private/secret-name.txt,"),
           raw.replace(b",decoded,", b",password=canary-03C,"),
           raw.replace(b"1,100000,2,", b"1,9999999,2,"),
           raw.replace(b"1,0,1,0,1,", b"1,0,1,0,93847561029384,")]
    for data in bad:
        try:
            report(data)
        except ValueError as error:
            require(str(error) == "invalid 03C observation", "unsafe error details")
        else:
            raise RuntimeError("03C: invalid capture accepted")
    exported = raw + b"".join(documents.values())
    for secret in (b"canary-03C", b"private-token", b"clipboard-text", b"secret-name.txt",
                   b"192.0.2.13", b"938475610293", b"57123"):
        require(secret not in exported, "private field exported")
    expected = (ROOT / "next/tests/observations.sha256").read_text(encoding="ascii")
    digests = {k: hashlib.sha256(v).hexdigest() for k, v in documents.items()}
    require(digests == {name: digest for digest, name in (line.split() for line in expected.splitlines())},
            "review report digest before publishing")
    save(out / "observations", documents)
    return dict(totals=totals, sha256=digests)


if __name__ == "__main__":
    import sys
    replay = Path(sys.argv[1]).resolve()
    print(verify(replay, replay.parent))
