"""Validate native runs or, separately, inspect linked cross outputs."""
import argparse
import hashlib
import json
from pathlib import Path
import platform
import struct
import subprocess
from macos import inspect
from test_measurements import verify as verify_observations
from test_directory import verify as verify_directory

ROOT = Path(__file__).resolve().parents[1]


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def arch(data):
    if data[:2] == b"MZ":
        offset = struct.unpack_from("<I", data, 60)[0]
        require(data[offset:offset+4] == b"PE\0\0", "invalid PE signature")
        return {0x8664: "windows-x64"}[struct.unpack_from("<H", data, offset + 4)[0]]
    if data[:6] == b"\x7fELF\x02\x01":
        return {62: "linux-x64", 183: "linux-arm64"}[struct.unpack_from("<H", data, 18)[0]]
    if data[:4] == b"\xcf\xfa\xed\xfe":
        return {0x100000c: "macos-arm64"}[struct.unpack_from("<I", data, 4)[0]]
    raise RuntimeError("not a supported executable")


def measure(path, target):
    data = path.read_bytes()
    actual = arch(data)
    require(actual == target, f"{path}: wanted {target}, got {actual}")
    return {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def smoke(out, binaries):
    def run(name, *args, status=0):
        proc = subprocess.run([str(binaries[name]), *args], capture_output=True, timeout=20)
        (out / (name + ("-negative" if args else "") + ".log")).write_bytes(proc.stdout + proc.stderr)
        require(proc.returncode == status, f"{name} exited {proc.returncode}, see {out}")
        return proc.stdout, proc.stderr

    run("empty")
    require(b"03B passed" in run("contract")[0], "native contract checks failed")
    js = subprocess.run(["node", str(ROOT / "tests/contract.mjs"), str(out)],
                        capture_output=True, timeout=60)
    (out / "contract-js.log").write_bytes(js.stdout + js.stderr)
    require(js.returncode == 0 and b"03B passed" in js.stdout, f"see {out / 'contract-js.log'}")
    for name in ["desktop", "server"]:
        require((name + " | offline").encode() in run(name)[0], f"{name} failed to start")
    trace = run("replay")[0]
    require(trace == run("replay")[0], "non-deterministic B01 trace")
    for accepted in (1, 2):
        summary = f"accepted={accepted} operational=1 history=1 outstanding=0"
        require(trace.count(summary.encode()) == 2, f"bad B01 count: {summary}")
    error = run("replay", "--inject-stale-write", status=1)[1]
    require(b"B01 failed" in error and b"probe.writes" in error, "stale write went undetected")
    if "native" in binaries:
        require(b"released twice" in run("native")[0], "native teardown failed")
    return hashlib.sha256(trace.replace(b"\r\n", b"\n")).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--run", type=Path)
    group.add_argument("--inspect", type=Path)
    parser.add_argument("--target", required=True)
    parser.add_argument("--rtc", action="store_true")
    parser.add_argument("--mac13", action="store_true", help="enforce 13.0 on the SDK probe too")
    parser.add_argument("--h264", action="store_true")
    args = parser.parse_args()
    out = (args.run or args.inspect).resolve()
    if args.inspect and args.target.startswith(("x86_64-", "aarch64-")):
        system = args.target.split("-")[1].split(".")[0]
        machine = {"x86_64": "x64", "aarch64": "arm64"}[args.target.split("-")[0]]
        target = system + "-" + machine
    else:
        target = args.target
    names = ["empty", "desktop", "server", "replay", "contract", "tool", "directory", "signal_test"]
    if args.rtc:
        names.append("native")
    if args.h264:
        names.append("h264")
    binaries = {k: out / (k + (".exe" if target.startswith("windows") else "")) for k in names}
    sizes = {k: measure(v, target) for k, v in binaries.items()}
    stages = ["empty", "desktop", "native", "integrated_h264", "optional"]
    deltas = {k: sizes[k]["bytes"] - sizes[prev]["bytes"]
              if k in sizes and prev in sizes else None for prev, k in zip(stages, stages[1:])}
    result = dict(target=target, validated_by="execution" if args.run else "headers-only",
                  host=platform.platform(), artifacts=sizes, increment_bytes=deltas)
    if target == "macos-arm64":
        limit = 14 if args.rtc and not args.mac13 else 13
        result["minos"] = {name: inspect(path, limit) for name, path in binaries.items()}
    if args.run:
        html = (out / "web/index.html").read_bytes()
        require(html == (ROOT / "web/index.html").read_bytes(), "web output changed")
        result["web_sha256"] = hashlib.sha256(html).hexdigest()
        for name in ("wire.mjs", "schema.mjs", "recent.mjs", "login.mjs",
                     "style.css", "entry.mjs", "binding.mjs", "session.mjs", "scene.mjs", "arrival.mjs", "receive.mjs"):
            require((out / "web" / name).read_bytes() == (ROOT / "web" / name).read_bytes(), name)
        first = sum((out / "web" / f).stat().st_size for f in ("index.html", "entry.mjs", "style.css"))
        require(first <= 64 * 1024, "browser entry exceeded uncompressed budget")
        result["web_entry_bytes"] = first
        result["trace_sha256"] = smoke(out, binaries)
        result["observations"] = verify_observations(binaries["replay"], out)
        result["directory"] = verify_directory(binaries["directory"], out)
        signals = subprocess.run(["node", str(ROOT / "tests/signaling.mjs"), str(out)],
                                 capture_output=True, timeout=60)
        require(signals.returncode == 0 and b"04B passed" in signals.stdout,
                "04B failed, run node tests/signaling.mjs with the build directory")
        result["signaling"] = signals.stdout.decode("ascii").strip()
        (out / "signaling.log").write_text(result["signaling"] + "\n", encoding="utf-8")
        print(result["signaling"])
        arrival = subprocess.run(["node", str(ROOT / "tests/arrival.mjs"), str(out)],
                                 capture_output=True, timeout=30)
        require(arrival.returncode == 0 and b"06B passed" in arrival.stdout,
                "06B failed, run node tests/arrival.mjs with the build directory")
        result["arrival"] = arrival.stdout.decode("ascii").strip()
        print(result["arrival"])
        print("03C passed", result["observations"]["totals"])
        require(result["trace_sha256"] == "058b932c5284be16f8ad51130943638a2d21a6415570ff4eff3c0ca9783f428f",
                "B01 trace changed from 03A")
        result["contract"] = (out / "contract-js.log").read_text(encoding="utf-8").strip()
        if args.h264:
            test = subprocess.run([str(binaries["h264"])], capture_output=True, timeout=30)
            (out / "h264.log").write_bytes(test.stdout + test.stderr)
            require(test.returncode == 0 and b"3 decoded frames" in test.stdout, "H.264 round trip failed")
            result["h264_probe"] = test.stdout.decode("ascii").strip()
    (out / "summary.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(target, result["validated_by"], {k: v["bytes"] for k, v in sizes.items()}, result.get("trace_sha256", ""))


if __name__ == "__main__":
    main()
