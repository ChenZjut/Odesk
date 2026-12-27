"""60-second synthetic transfer. Only the ephemeral TURN helper is measured."""
import json
from pathlib import Path
import subprocess
import sys
import time

import psutil

out = Path(sys.argv[1]).resolve()
child = subprocess.Popen(["node", Path(__file__).with_suffix(".mjs"), out],
                         text=True, stdout=subprocess.PIPE)
try:
    process = psutil.Process(int(child.stdout.readline()))
    assert process.ppid() == child.pid and Path(process.exe()).resolve().parent == out
    if hasattr(process, "cpu_affinity"):
        process.cpu_affinity(process.cpu_affinity()[:2])
    cpu, rss = [], []
    process.cpu_percent()
    start = time.monotonic()
    while child.poll() is None and time.monotonic()-start < 115:
        try:
            value = process.cpu_percent(interval=1)
            rss.append(process.memory_info().rss)
            cpu.append(value)
        except psutil.NoSuchProcess:
            break
    summary = json.loads(child.stdout.readline())
    assert child.wait(timeout=6) == 0 and len(rss) >= 60
    summary.update(platform=sys.platform, turnCpuPctOfTwo=[round(v/2, 2) for v in cpu],
                   turnRssBytes=rss, peakRssBytes=max(rss), peakCpuPctOfTwo=max(cpu)/2)
    (out/"integration-load.json").write_text(json.dumps(summary, indent=2)+"\n", encoding="utf8")
    print("60 intervals, bps", summary["bps"], "peak relay RSS", max(rss), "peak CPU / 2", max(cpu)/2)
finally:
    if child.poll() is None:
        child.terminate()
        child.wait(timeout=6)
