"""Summarize a full 06C batch. Keep raw clocks local or in the short-lived CI artifact."""
import argparse
import json
from pathlib import Path


def summary(folder, name):
    data = json.loads((folder / ("integration-" + name + ".json")).read_text(encoding="utf8"))
    rows = data["rows"]
    if data.get("failure") or not data["synthetic"] or len(rows) != 40:
        raise ValueError("requires a complete synthetic 20+20 batch")
    result = {"build": data.get("version", data.get("platform"))}
    for path in ("direct", "turn"):
        group = [r for r in rows if r["route"] == (path+"-udp" if path == "turn" and name == "native" else path)]
        if [r["round"] for r in group] != list(range(1, 21)):
            raise ValueError("missing or repeated attempt")
        for row in group:
            if name == "native":
                passed = all(row[side]["done"] and row[side]["frames"] == 2 and
                             row[side]["reason"] == "cancelled" for side in ("host", "viewer"))
            else:
                passed = row.get("clean") and row["path"]["packets"] == 8 and not row.get("failed")
            if not passed or (path == "turn" and row["relay"]["dropped"]):
                raise ValueError("failed attempt in group")
        metrics = {"n": len(group)}
        for key in ("firstMs", "ackMs", "visibleMs"):
            ordered = sorted(r[key] for r in group)
            metrics[key] = dict(p50=ordered[9], p95=ordered[18], maximum=ordered[-1])
        if path == "turn":
            metrics["peakQueueBytes"] = max(r["relay"]["peak"] for r in group)
        result[path] = metrics
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("out", type=Path)
    parser.add_argument("--chrome", action="store_true")
    parser.add_argument("--load", action="store_true")
    args = parser.parse_args()
    report = {"network": "synthetic-loopback", "native": summary(args.out, "native")}
    if args.chrome:
        report["chrome"] = summary(args.out, "chrome")
    if args.load:
        load = json.loads((args.out / "integration-load.json").read_text(encoding="utf8"))
        samples = load["samples"]
        if len(samples) != 60 or load["stats"]["dropped"] or len(load["turnRssBytes"]) < 60:
            raise ValueError("incomplete relay load window")
        report["load"] = {k: load[k] for k in ["platform", "bytesEach", "bps", "peakRssBytes", "peakCpuPctOfTwo"]}
        report["load"].update(budget=load["stats"]["budget"], peakQueueBytes=load["stats"]["peak"],
                              windowMs=sum(s["ms"] for s in samples),
                              peakBps=round(max(8000*s["bytes"]/s["ms"] for s in samples)))
    print(json.dumps(report, indent=2))
