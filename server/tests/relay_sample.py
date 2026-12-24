"""Sample aggregate Linux uplink counters, CPU usage and available memory.

python3 tests/relay_sample.py eth0 --seconds 300 > baseline.csv
CSV goes to stdout and summary statistics to stderr. No traffic is generated.
"""
import argparse
import csv
import math
from pathlib import Path
import re
import sys
import time


def cpu():
    with open("/proc/stat", encoding="ascii") as source:
        ticks = [int(v) for v in source.readline().split()[1:9]]
    return sum(ticks), ticks[3] + ticks[4]  # idle + iowait


def memory_mib():
    with open("/proc/meminfo", encoding="ascii") as source:
        for line in source:
            if line.startswith("MemAvailable:"):
                return round(int(line.split()[1]) / 1024, 1)
    raise ValueError("MemAvailable missing")


def counters(directory):
    names = ("tx_bytes", "rx_bytes", "tx_dropped", "rx_dropped")
    return tuple(int((directory / name).read_text()) for name in names)


def rates(before, after, seconds):
    changes = [end - start for start, end in zip(before, after)]
    if seconds <= 0 or min(changes) < 0:
        raise ValueError("Clock or counter reset. Start a new recording.")
    tx, rx, tx_drop, rx_drop = changes
    return tx * 8 / seconds / 1e6, rx * 8 / seconds / 1e6, tx_drop, rx_drop


def percentile(ordered, fraction):
    return ordered[math.ceil(len(ordered) * fraction) - 1]


def report(label, values):
    if not values:
        return
    values.sort()
    print(f"TX Mbps {label} n={len(values)} p50={percentile(values, .5):.3f} "
          f"p95={percentile(values, .95):.3f} p99={percentile(values, .99):.3f} "
          f"max={values[-1]:.3f} over3={sum(x > 3 for x in values)}", file=sys.stderr)


def sample(interface, duration):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}", interface):
        raise ValueError("Specify a single uplink interface, e.g. eth0")
    if not 1 <= duration <= 3600:
        raise ValueError("Duration must be 1 to 3600 seconds")
    directory = Path("/sys/class/net") / interface / "statistics"
    if not directory.is_dir():
        raise ValueError("Run on Linux and check the uplink interface name")

    writer = csv.writer(sys.stdout)
    writer.writerow(["epoch_s", "window_ms", "tx_Mbps", "rx_Mbps", "tx_drop_delta",
                     "rx_drop_delta", "group_ms", "group_tx_Mbps", "host_cpu_pct",
                     "available_MiB"])
    bursts, groups = [], []
    ticks, idle = cpu()
    previous = base = counters(directory)
    start = last = group_start = deadline = time.monotonic()
    while last - start < duration:
        deadline += 0.1
        time.sleep(max(0, deadline - time.monotonic()))
        current = counters(directory)
        now = time.monotonic()
        if now - deadline > 0.05:
            deadline = now  # Skip missed ticks on a busy host.
        elapsed = now - last
        tx, rx, td, rd = rates(previous, current, elapsed)
        bursts.append(tx)
        row = [round(time.time(), 3), round(elapsed * 1000, 2), round(tx, 5),
               round(rx, 5), td, rd]
        window = now - group_start
        if window >= .98 or now - start >= duration:
            total, idle_total = cpu()
            load = ""
            if total > ticks and 0 <= idle_total - idle <= total - ticks:
                load = round(100 * (1 - (idle_total - idle) / (total - ticks)), 1)
            group = rates(base, current, window)[0]
            if .9 <= window <= 1.2:
                groups.append(group)
            row.extend([round(window * 1000, 2), round(group, 5), load, memory_mib()])
            ticks, idle, base, group_start = total, idle_total, current, now
        else:
            row.extend([""] * 4)
        writer.writerow(row)
        last, previous = now, current
    report("~100ms", bursts)
    report("~1s", groups)
    print("NIC totals include other traffic. Gateway loss and delivery are unknown.",
          file=sys.stderr)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("interface", nargs="?")
    parser.add_argument("--seconds", type=int, default=120)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        assert rates((0, 0, 1, 1), (37500, 6250, 1, 2), .1) == (3.0, .5, 0, 1)
        assert percentile(range(1, 101), .95) == 95
        try:
            rates((1, 0, 0, 0), (0, 0, 0, 0), 1)
        except ValueError:
            pass
        else:
            raise AssertionError("Counter reset went undetected")
        print("OK: units, percentile, counter reset")
    elif args.interface:
        try:
            sample(args.interface, args.seconds)
        except (ValueError, OSError) as error:
            parser.error(str(error))
    else:
        parser.error("Specify an interface or --self-test")
