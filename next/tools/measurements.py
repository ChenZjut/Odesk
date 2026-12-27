"""Offline 03C reports for the native replay, with a strict numeric input boundary."""
import csv
from collections import defaultdict
from io import StringIO
import json
from pathlib import Path

NA = "NA"
HEADERS = {
    "runs": "batch,run,pair,group,case,repeat,seed,expected,observed,requested_codec,actual_codec,encoder,decoder,capture,render,first_route,last_route,retries,route_changes,form_ms,frame_ms,control_ms,feedback_ms,recover_ms,user_wait_ms,actor,clicks,decisions,fields,system_prompts,remedies,unauthorized_actions,reason,evidence,verdict",
    "events": "run,endpoint,clock_id,mono_us,seq,root_A,parent_A,A,S,G,R,P,D,Q,T,source_frame,input_id,event,value,unit,reason,active_resources",
    "seconds": "run,second,scope,owner,S,G,R,D,requested_fps,negotiated_fps,effective_fps,changed,captured,encoded,sent,received,decoded,presented,repeated,short_px,freeze_ms,limited_by,rtt_ms,lost_packets,pool_bps,grant_bps,video_B,audio_B,repair_B,control_B,file_B,download_B,turn_tx_B,nic_tx_B,shaped_tx_B,cloud_tx_B,queued_items,queue_B,oldest_ms,acked_B,audio_gap_ms,cpu_pct,available_MiB,resident_MiB,threads,handles,gpu_pct,gpu_MiB,active_tasks,subscriptions",
}
COLUMNS = "series mono_us seq parent_A A S G R P D Q T source_frame input_id event reason value active_resources".split()
UNITS = {"queued_items": "items", "queue_B": "B", "oldest_ms": "ms",
         "floor_bps": "bps", "ceiling_bps": "bps", "grant_bps": "bps"}
STEPS = set(("attempt admitted input_ready presented stopped ignored retry media_arrived decoded "
             "input_sent ack_received ack_accepted ack_completed ack_rejected ack_cancelled ack_unknown "
             "feedback network_lost network_back signaling_ready resumed route_changed released "
             "clip_write file_block").split()) | UNITS.keys()
REASONS = set(("none local_stop remote_close cancelled notice_failed transport_failed denied timeout "
               "revoked network stale duplicate unsupported expired conflict full gap busy unverified congestion").split())
CASES = {1: "B01_H1", 2: "B01_H2", 3: "B01_admit_H1", 4: "B01_admit_H2",
         5: "probe", 6: "resume", 7: "child", 8: "notice_failed", 9: "transport_failed", 10: "lost_ack"}
FRAMES = {"media_arrived": "received", "decoded": "decoded", "presented": "presented"}
IDS = "parent_A A S G R P D Q T source_frame input_id".split()


def check(ok):
    # Never echo an untrusted field or an entire record in a diagnostic.
    if not ok:
        raise ValueError("invalid 03C observation")


def parse(raw):
    check(0 < len(raw) <= 1024 * 1024 and raw.isascii())
    captures = defaultdict(dict)
    for line in raw.decode("ascii").splitlines():
        fields = line.split(",")
        check(len(fields) == len(COLUMNS))
        row = dict(zip(COLUMNS, fields))
        check(row["event"] in STEPS and row["reason"] in REASONS)
        for k, v in row.items():
            if k in ("event", "reason"):
                continue
            check(0 < len(v) <= 20 and v.isdecimal())
            n = int(v)
            limit = 512 if k in IDS else 2**64-1 if k == "mono_us" else 2**32-1
            check(str(n) == v and n <= limit)
            row[k] = n
        step, series, seq = row["event"], row["series"], row["seq"]
        check(series in CASES and 1 <= seq <= 256 and row["A"])
        check(step in UNITS or row["value"] == 0)
        check(step != "stopped" or row["reason"] != "none")
        check((step == "retry") == bool(row["parent_A"]))
        if step in FRAMES or step == "feedback":
            check(row["source_frame"])
        if step.startswith("ack_") or step in ("input_sent", "feedback", "clip_write", "file_block"):
            check(row["Q"])
        if step in ("input_sent", "feedback"):
            check(row["input_id"])
        if step not in ("attempt", "retry", "stopped", "ignored"):
            check(all(row[k] for k in ("S", "G", "R", "P", "D")))
        check(captures[series].setdefault(seq, row) == row)
    check(captures)
    return captures


def normalize(raw):
    runs = defaultdict(list)
    for series, indexed in sorted(parse(raw).items()):
        previous = -1
        parents = {}
        gap = len(indexed) != max(indexed)
        for seq, row in sorted(indexed.items()):
            check(row["mono_us"] >= previous)
            previous = row["mono_us"]
            a, parent = row["A"], row["parent_A"]
            if row["event"] in ("attempt", "retry"):
                check(a not in parents and (not parent or parent in parents))
                parents[a] = parent
            check(a in parents)
            root = a
            while parents[root]:
                root = parents[root]
            row.update(run=f"C{series}-{root}", root_A=root, parent_A=parents[a],
                       endpoint="controller", clock_id=f"C{series}", gap=gap)
            runs[row["run"]].append(row)
    return runs


def delta(start, end):
    if start is None or end is None or start > end:
        return NA
    # Exact microseconds, with no rounding through binary floating point.
    ms, us = divmod(end - start, 1000)
    return f"{ms}.{us:03d}"


def event_record(row):
    out = {k: row[k] for k in HEADERS["events"].split(",") if k in row}
    for field in IDS:
        if not row[field]:
            out[field] = NA
    out["unit"] = UNITS.get(row["event"], NA)
    if out["unit"] == NA:
        out["value"] = NA
    return out


def summarize(rows):
    first = rows[0]
    run, series = first["run"], first["series"]
    times, sessions, frames, probes, seconds = {}, set(), {}, {}, {}
    seen = set()
    context = None
    attempt = first["A"]
    generations = set()
    path = None
    stop = None
    outstanding = None
    retry = resumes = changes = recoveries = ignored = 0
    recovery_start = None
    recovering = False
    opened = False
    first_feedback = False
    first_probe = None
    ready = {}
    measurements = {}
    for row in rows:
        t, step = row["mono_us"], row["event"]
        ctx = tuple(row[k] for k in ("A", "S", "G", "P", "D"))
        stream = (ctx, row["R"])
        fid = (ctx, row["source_frame"])
        op = (ctx, row["Q"], row["T"], row["input_id"])
        if step == "released" and stop is not None and ctx == context:
            outstanding = row["active_resources"]
            continue
        if step == "ignored" or stop is not None:
            ignored += 1
            continue
        if step == "attempt":
            times["start"] = t
            continue
        if step == "retry":
            retry += 1
            attempt = row["A"]
            context = None
            continue
        if row["A"] != attempt:
            ignored += 1
            continue
        if step in ("admitted", "resumed"):
            if step == "admitted":
                if row["S"] in sessions:
                    ignored += 1
                    continue
                sessions.add(row["S"])
                times.setdefault("admit", t)
            else:
                if not context or ctx[:2] != context[:2] or ctx[:3] in generations:
                    ignored += 1
                    continue
                resumes += 1
            context, path = ctx, row["R"]
            generations.add(ctx[:3])
            ready = {"opened": t}
            opened = True
            continue
        if step == "stopped":
            if context and ctx != context:
                ignored += 1
                continue
            stop = row["reason"]
            outstanding = row["active_resources"]
            continue
        if not context or ctx != context:
            ignored += 1
            continue
        if step == "route_changed":
            if path != row["R"]:
                changes += 1
                path = row["R"]
            continue
        if row["R"] != path:
            ignored += 1
            continue
        if step == "network_lost":
            opened = False
            ready = {}
            continue
        if step == "network_back":
            if not opened and recovery_start is None:
                recovery_start = t
                recovering = True
            continue
        if step == "signaling_ready" and recovering:
            measurements.setdefault("relogin_ms", delta(recovery_start, t))
            continue
        if not opened:
            ignored += 1
            continue
        if step in FRAMES or step in UNITS:
            bucket = (t // 1000000, stream)
            sample = seconds.setdefault(bucket, dict(run=run, second=bucket[0], scope="stream",
                                        owner="controller", **{k: row[k] for k in ("S", "G", "R", "D")}))
            if step in UNITS:
                if step in ("queued_items", "queue_B", "oldest_ms"):
                    sample[step] = max(sample.get(step, 0), row["value"])
                elif step == "grant_bps":
                    sample["grant_bps"] = row["value"]
                    sample["limited_by"] = row["reason"]
                continue
            if (step, fid) in seen:
                ignored += 1
                continue
            seen.add((step, fid))
            counter = FRAMES[step]
            sample[counter] = sample.get(counter, 0) + 1
            frames.setdefault(fid, {})[step] = t
            if recovering and step == "media_arrived":
                measurements.setdefault("recover_data_ms", delta(recovery_start, t))
            if step == "presented":
                ready.setdefault("frame", t)
                if recovering:
                    measurements.setdefault("recover_frame_ms", delta(recovery_start, t))
                if "frame" not in times:
                    times["opened"] = ready["opened"]
                    times["frame"] = t
                    times["arrival"] = frames[fid].get("media_arrived")
                    times["decode"] = frames[fid].get("decoded")
        elif step == "input_ready":
            ready.setdefault("input", t)
        elif step in ("clip_write", "file_block"):
            probes.setdefault(op, {"sent": t})
        elif step == "input_sent":
            if "control" not in ready or op in probes:
                ignored += 1
                continue
            if first_probe is None:
                first_probe = op
            probes[op] = {"sent": t}
            times.setdefault("sent", t)
        elif step.startswith("ack_") or step == "feedback":
            probe = probes.get(op)
            if not probe or step in probe:
                ignored += 1
                continue
            if step == "feedback":
                shown = frames.get(fid, {}).get("presented")
                if shown is None or shown < probe["sent"] or "ack_rejected" in probe or "ack_cancelled" in probe:
                    ignored += 1
                    continue
                if op == first_probe:
                    first_feedback = True
                    measurements["feedback_ms"] = delta(probe["sent"], shown)
                if recovering and probe["sent"] >= recovery_start:
                    recoveries += 1
                    measurements.setdefault("recover_ms", delta(recovery_start, shown))
                    recovering = False
                    recovery_start = None
            elif op == first_probe:
                measurements[step + "_ms"] = delta(probe["sent"], t)
            probe[step] = t
        if "input" in ready and "frame" in ready:
            ready["control"] = max(ready["input"], ready["frame"])
            times.setdefault("control", ready["control"])

    for metric, left, right in [("signaling", "start", "admit"), ("media", "opened", "arrival"),
                                ("decode", "arrival", "decode"), ("render", "decode", "frame"),
                                ("frame", "start", "frame"), ("control", "start", "control")]:
        measurements[metric + "_ms"] = delta(times.get(left), times.get(right))
    missing = first["gap"] or stop is None or outstanding != 0
    if first["gap"]:
        measurements = {key: NA for key in measurements}
    result = dict(admissions=len(sessions), resumes=resumes, recoveries=recoveries,
                  first_operations=int("sent" in times), first_feedback=int(first_feedback),
                  ignored=ignored, disconnect=stop or NA, incomplete=missing, outstanding=outstanding,
                  **measurements)
    expected = {8: "notice_failed", 9: "transport_failed", 10: "timeout"}.get(series, "feedback")
    if series <= 4:
        expected = "cancelled" if first["A"] == 1 else "frame"
    observed = "feedback" if first_feedback else "frame" if "control" in times and series <= 4 else stop
    record = dict(batch="03C", run=run, group="C", case=CASES[series], repeat=1,
                  expected=expected, observed=observed or NA, retries=retry, route_changes=changes,
                  reason=stop or NA, evidence=run, verdict="缺测" if missing else "通过" if observed == expected else "失败")
    for k in ("frame_ms", "control_ms", "feedback_ms", "recover_ms"):
        record[k] = measurements.get(k, NA)
    return record, result, list(seconds.values())


def table(name, rows):
    out = StringIO()
    writer = csv.DictWriter(out, fieldnames=HEADERS[name].split(","), restval=NA, lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return out.getvalue().encode("utf-8")


def report(raw):
    runs = normalize(raw)
    records, events, seconds, details = [], [], [], {}
    for run, rows in runs.items():
        record, summary, samples = summarize(rows)
        records.append(record)
        details[run] = summary
        events.extend(event_record(row) for row in rows)
        seconds.extend(samples)
    events.sort(key=lambda e: (int(e["clock_id"][1:]), e["seq"]))
    totals = {key: sum(row[key] for row in details.values() if not row["incomplete"])
              for key in ("admissions", "resumes", "recoveries", "first_operations", "first_feedback")}
    totals.update(roots=len(runs), events=len(events), samples=len(seconds),
                  incomplete=sum(row["incomplete"] for row in details.values()))
    batch = dict(batch="03C", revision="02C-v1", group="C", simulated=True, clock="controller_us",
                 capture="replay", network="offline", hardware=NA, codec=NA, window_ms=1000,
                 missing="no live transport, SDK, device or resource measurements",
                 totals=totals, stages=details)
    return {"runs.csv": table("runs", records), "events.csv": table("events", events),
            "seconds.csv": table("seconds", seconds),
            "batch.json": (json.dumps(batch, indent=2, sort_keys=True) + "\n").encode()}


def save(out, reports):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    for name in ("batch.json", "runs.csv", "events.csv", "seconds.csv"):
        (out / name).write_bytes(reports[name])
