"""Supplemental compile/link checks on hosts without the four native runners."""
import argparse
from pathlib import Path
import subprocess
import sys
from sdk import LOCK, sha256

root = Path(__file__).resolve().parents[1]
targets = ["x86_64-windows-gnu", "aarch64-macos.13.0",
           "x86_64-linux-gnu.2.31", "aarch64-linux-gnu.2.31"]
rtc_targets = {"x86_64-linux-gnu.2.31": "linux-x64", "aarch64-linux-gnu.2.31": "linux-arm64",
               "aarch64-macos.14.0": "macos-arm64"}
programs = {
    "empty": ["apps/empty.cpp"],
    "desktop": ["apps/desktop.cpp", "desktop/view.cpp", "wire/protocol.cpp"],
    "tool": ["apps/tool.cpp", "wire/protocol.cpp"],
    "contract": ["tests/contract.cpp", "wire/protocol.cpp", "wire/delivery.cpp"],
    "directory": ["tests/directory.cpp", "devices/target.cpp", "devices/directory.cpp",
                  "devices/checkpoint.cpp", "devices/legacy.cpp", "session/coordinator.cpp"],
    "server": ["server/main.cpp", "signaling/login.cpp", "signaling/crypto.cpp", "wire/protocol.cpp"],
    "signal_test": ["tests/signaling.cpp", "signaling/broker.cpp", "signaling/client.cpp",
                    "signaling/login.cpp", "signaling/crypto.cpp", "wire/protocol.cpp", "wire/delivery.cpp",
                    "devices/directory.cpp", "devices/target.cpp", "devices/checkpoint.cpp"],
    "replay": ["tests/replay.cpp", "tests/observations.cpp", "trace/recorder.cpp",
               "session/coordinator.cpp", "desktop/view.cpp", "wire/protocol.cpp", "wire/delivery.cpp"],
}


def build(target, rtc):
    out = root / "build" / "cross" / target
    out.mkdir(parents=True, exist_ok=True)
    with (out / "build.log").open("w", encoding="utf-8") as log:
        for name, sources in programs.items():
            output = out / (name + (".exe" if "windows" in target else ""))
            # The offline binaries have no standard C++ runtime dependencies.
            cmd = ["zig", "cc", "-target", target, "-std=c++20", "-DNDEBUG", "-O2",
                   "-fno-exceptions", "-fno-rtti", "-I.", *sources, "-o", str(output)]
            if name in ("directory", "signal_test") and "windows" in target:
                cmd.append("-lws2_32")
            if name in ("server", "signal_test"):
                cmd.append("-lbcrypt" if "windows" in target else "-DODESK_CROSS_INSPECT")
            print(" ".join(cmd), file=log, flush=True)
            subprocess.run(cmd, cwd=root, stdout=log, stderr=subprocess.STDOUT, check=True)
        if rtc:
            key = rtc_targets[target]
            folder = root / "build" / "sdk" / key
            sdk = folder / LOCK["assets"][key][1]
            lib = sdk / "lib" / "libwebrtc.a"
            if sha256(lib) != LOCK["libraries"][key]:
                raise RuntimeError("modified SDK library")
            is_mac = key == "macos-arm64"
            flags = ["-DWEBRTC_MAC", "-framework", "Foundation", "-framework", "Security",
                     "-framework", "CoreFoundation", "-framework", "SystemConfiguration"] if is_mac else [
                     "-DWEBRTC_LINUX", "-lpthread", "-ldl", "-lm"]
            cmd = ["zig", "c++", "-target", target, "-std=c++20", "-DNDEBUG", "-O2",
                   "-fno-exceptions", "-fno-rtti", "-I.", "-DWEBRTC_POSIX", *flags,
                   "-isystem", str(sdk / "include"), "-isystem", str(sdk / "include/third_party/abseil-cpp"),
                   "apps/native.cpp", "desktop/view.cpp", "adapters/webrtc/runtime.cpp",
                   str(lib), "-o", str(out / "native")]
            print(" ".join(cmd), file=log, flush=True)
            subprocess.run(cmd, cwd=root, stdout=log, stderr=subprocess.STDOUT, check=True)
    subprocess.run([sys.executable, "tools/verify.py", "--inspect", str(out),
                    "--target", target] + (["--rtc"] if rtc else []), cwd=root, check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", choices=sorted(set(targets) | set(rtc_targets)))
    parser.add_argument("--rtc", action="store_true", help="link verified SDKs prepared with sdk.py")
    args = parser.parse_args()
    if subprocess.check_output(["zig", "version"], text=True).strip() != "0.13.0":
        sys.exit("Use Zig 0.13.0 for comparable cross evidence")
    failed = []
    if args.rtc and args.target and args.target not in rtc_targets:
        parser.error("Use native Windows MSVC or the macOS 14 SDK probe")
    defaults = [target for target in rtc_targets if "linux" in target] if args.rtc else targets
    for target in ([args.target] if args.target else defaults):
        try:
            build(target, args.rtc)
        except subprocess.CalledProcessError as exc:
            print(exc, file=sys.stderr)
            failed.append(target)
    if failed:
        sys.exit("Cross checks failed: " + ", ".join(failed))
