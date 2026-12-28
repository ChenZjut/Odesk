"""03A–10A boundaries, message bindings and 02C-v1 deterministic samples."""
import hashlib
import os
from pathlib import Path
import re
import struct
import wire

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
# Only composition roots and tests connect multiple layers.
ALLOW = {
    "apps": {"desktop", "session", "adapters", "wire", "trace", "devices", "signaling"},
    "signaling": {"devices", "wire", "ports"},
    "devices": set(),
    "trace": {"ports"},
    "wire": set(),
    "desktop": {"session/view.hpp"},
    "session": {"ports"},
    "ports": set(),
    "adapters": {"ports"},
    "server": {"signaling"},
    "tests": {"session", "ports", "desktop", "wire", "trace", "devices", "signaling",
              "apps/observed_operation.hpp"},
}
SYSTEM = {"stdint.h", "stdio.h", "string.h", "stddef.h"}
SOURCES = {".h", ".hpp", ".hh", ".hxx", ".c", ".cc", ".cpp", ".cxx", ".mm", ".inl"}


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def violation(file, text):
    layer = file.parts[0]
    if layer not in ALLOW:
        return "unclassified source"
    # Disallow path traversal, macro includes and direct SDK use in business code.
    code = re.sub(r"/\*.*?\*/|//[^\n]*", "", text.replace("\\\n", ""), flags=re.S)
    if layer in ("session", "ports", "desktop", "wire", "trace", "devices", "signaling") and re.search(
            r"\b(?:webrtc|slint|rtc)\s*::|\b(?:HWND|ID3D\w+|IOSurfaceRef|CVPixelBufferRef|wl_surface)\b", code):
        return "foreign type"
    for line in code.splitlines():
        if not re.match(r"\s*#\s*(include|import)|\s*(?:export\s+)?import\b", line):
            continue
        match = re.fullmatch(r'\s*#\s*include\s*[<"]([\w./-]+)[>"]\s*', line)
        if not match:
            return "unresolved import " + line
        name = match[1]
        if name in SYSTEM:
            continue
        if file.as_posix()=="adapters/audio/codec.hpp" and name=="opus.h":
            continue
        if file.as_posix()=="adapters/audio/windows.cpp" and name in (
                "windows.h","mmdeviceapi.h","audioclient.h","endpointvolume.h","initguid.h",
                "functiondiscoverykeys_devpkey.h","ksmedia.h","new"):
            continue
        if file.as_posix() in ("adapters/screen/mac.mm","adapters/audio/mac.mm") and name in (
                "AVFoundation/AVFoundation.h","CoreAudio/CoreAudio.h"):
            continue
        if file.as_posix()=="adapters/audio/mac.mm" and name in ("atomic","memory","new"):
            continue
        if file.as_posix()=="tests/audio_source.cpp" and name in ("math.h","new","adapters/audio/device.hpp"):
            continue
        if file.as_posix()=="tests/audio.cpp" and name in ("math.h","adapters/audio/codec.hpp"):
            continue
        if file.as_posix() == "tests/turn.c" and name == "juice/juice.h":
            continue
        if file.as_posix() == "tests/duplex.cpp" and name in (
                "rtc/rtc.h", "adapters/channel/channel.hpp", "adapters/screen/codec.hpp", "stdlib.h"):
            continue
        if file.as_posix() == "adapters/channel/channel.cpp" and name in (
                "rtc/rtc.h", "windows.h", "time.h", "poll.h", "unistd.h", "errno.h"):
            continue
        if file.as_posix() == "apps/endpoint.cpp" and name == "time.h":
            continue
        if file.as_posix() == "tests/screen_source.cpp" and name in ("adapters/screen/platform.hpp", "stdlib.h", "chrono"):
            continue
        if file.as_posix() == "tests/cadence.cpp" and name == "adapters/channel/pacing.hpp":
            continue
        if file.as_posix() == "tests/screen_resources.cpp" and name in (
                "windows.h", "psapi.h", "fcntl.h", "unistd.h", "mach/mach.h"):
            continue
        if file.as_posix() in ("apps/screen.cpp","apps/decode_queue.hpp") and name == "stdlib.h":
            continue
        if file.as_posix() == "adapters/screen/codec.cpp" and name in ("codec_api.h", "stdlib.h"):
            continue
        if file.as_posix() == "adapters/screen/d3d.hpp" and name in ("windows.h","d3d11_1.h","dxgi1_2.h"):
            continue
        if file.as_posix() == "adapters/screen/texture.cpp" and name == "new":
            continue
        if file.as_posix() == "adapters/screen/codec_worker.cpp" and name in (
                "libavutil/hwcontext_d3d11va.h",
                "stdlib.h", "windows.h", "libavcodec/avcodec.h", "libavutil/opt.h", "libavutil/hwcontext.h"):
            continue
        if file.as_posix() == "adapters/screen/worker.cpp" and name in (
                "windows.h", "wchar.h", "unistd.h", "sys/socket.h", "sys/wait.h", "signal.h",
                "spawn.h", "poll.h", "errno.h", "mach-o/dyld.h"):
            continue
        if file.as_posix() == "adapters/screen/apple.hpp" and name in (
                "CoreMedia/CoreMedia.h", "CoreVideo/CoreVideo.h", "Metal/Metal.h",
                "QuartzCore/CAMetalLayer.h", "VideoToolbox/VideoToolbox.h"):
            continue
        if file.as_posix() == "adapters/screen/apple.mm" and name in (
                "dispatch/dispatch.h", "metal_stdlib", "stdlib.h"):
            continue
        if file.as_posix() == "adapters/screen/mac.mm" and name in (
                "AppKit/AppKit.h", "QuartzCore/CATransaction.h", "CoreGraphics/CoreGraphics.h", "new"):
            continue
        if file.as_posix() == "tests/screen_apple.mm" and name == "adapters/screen/apple.hpp":
            continue
        if file.as_posix()=="tests/window.cpp" and name in ("adapters/screen/platform.hpp","windows.h"):
            continue
        if file.as_posix() == "tests/receiver.cpp" and name in (
                "adapters/screen/mac_keys.hpp", "adapters/screen/avcc.hpp", "adapters/channel/pacing.hpp"):
            continue
        if file.as_posix()=="adapters/screen/presenter.hpp" and name in ("dwmapi.h","stdlib.h"):
            continue
        if file.as_posix() in ("adapters/screen/windows.cpp", "adapters/screen/dxgi.cpp") and name in (
                "windows.h", "dwmapi.h", "wtsapi32.h", "d3d11.h", "dxgi1_2.h", "stdlib.h", "new", "atomic", "wchar.h"):
            continue
        if file.as_posix() == "devices/target.cpp" and name in ("winsock2.h", "ws2tcpip.h", "arpa/inet.h"):
            continue
        if file.as_posix() == "signaling/crypto.cpp" and name in (
                "windows.h", "bcrypt.h", "Security/Security.h", "CommonCrypto/CommonDigest.h",
                "openssl/rand.h", "openssl/evp.h", "openssl/x509.h"):
            continue
        if file.as_posix() == "tests/h264.cpp" and name in ("codec_api.h", "adapters/screen/codec.hpp"):
            continue
        if file.as_posix() == "adapters/screen/media_clock.hpp" and name == "chrono":
            continue
        parts = name.split("/")
        if set(parts) & {"", ".", ".."}:
            return "unsafe include " + name
        if layer == "adapters" and file.parts[1] == "webrtc" and parts[0] == "rtc_base":
            continue
        if parts[0] != layer and parts[0] not in ALLOW[layer] and name not in ALLOW[layer]:
            return "forbidden dependency " + name
        if not (ROOT / name).is_file():
            return "unknown project header " + name


def boundaries():
    files = []
    for directory, dirs, names in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in ("build", ".xmake", "__pycache__")]
        files.extend(Path(directory) / name for name in names)
    for path in sorted(files):
        rel = path.relative_to(ROOT)
        if path.suffix.lower() in SOURCES:
            error = violation(rel, path.read_text(encoding="utf-8"))
            require(not error, f"{rel}: {error}")
        if path.suffix in (".lua", ".html", ".js", ".ts", ".mjs"):
            text = path.read_text(encoding="utf-8")
            require(not re.search(r"business[/\\]|minirtc|\.\./(?:desktop|server|web)/", text, re.I), rel)
            if rel.parts[0] == "web":
                require(not re.search(r"\.\.[/\\]|webrtc\.lib|libwebrtc|slint", text, re.I), rel)
            if path.suffix == ".lua":
                for target, rules in re.findall(r'^target\("([^"]+)"\)(.*?)(?=^target\(|^if |\Z)', text, re.M | re.S):
                    if target in ("desktop", "session", "server", "web", "wire", "tool", "trace", "devices", "signaling"):
                        require(not re.search(r"adapters/|webrtc|rtc_sdk|add_(?:links|linkdirs|packages)\(", rules), target)
    for file, bad in [
        ("desktop/view.cpp", '#include "adapters/webrtc/runtime.h"'),
        ("desktop/view.cpp", '#include "session/coordinator.hpp"'),
        ("desktop/view.cpp", '# include "../adapters/webrtc/runtime.h"'),
        ("session/coordinator.cpp", '#include <rtc_base/thread.h>'),
        ("session/view.hpp", "slint::Window *window;"),
        ("ports/ports.hpp", "HWND window;"),
        ("server/main.cpp", '#include "desktop/view.hpp"'),
        ("wire/protocol.cpp", '#include "session/coordinator.hpp"'),
        ("session/audio.hpp", '#include <opus.h>'),
        ("session/audio.hpp", '#include "adapters/audio/device.hpp"'),
        ("desktop/view.cpp", '#include "wire/protocol.hpp"'),
        ("trace/recorder.cpp", '#include "wire/protocol.hpp"'),
        ("session/coordinator.cpp", '#include "trace/recorder.hpp"'),
        ("devices/directory.cpp", '#include "wire/protocol.hpp"'),
        ("session/coordinator.cpp", '#include "devices/directory.hpp"'),
        ("signaling/login.cpp", '#include <bcrypt.h>'),
        ("signaling/broker.cpp", '#include "desktop/view.hpp"'),
        ("wire/protocol.cpp", '#include "signaling/login.hpp"'),
        ("signaling/broker.cpp", '#include <rtc/rtc.h>'),
        ("adapters/channel/channel.cpp", '#include "signaling/broker.hpp"'),
        ("signaling/broker.cpp", '#include "adapters/screen/codec.hpp"'),
        ("ports/ports.hpp", '#include <d3d11.h>'),
        ("adapters/screen/dxgi.cpp", '#include "signaling/client.hpp"'),
        ("apps/screen.cpp", '#include "codec_api.h"'),
        ("desktop/view.mm", '#include <AppKit/AppKit.h>'),
        ("signaling/client.cpp", '#include "adapters/screen/input.hpp"'),
        ("adapters/screen/mac.mm", '#include "signaling/broker.hpp"'),
    ]:
        require(violation(Path(file), bad), f"missed illegal dependency {file}: {bad}")
    print("Module boundaries and 25 negative checks passed")


def block(name, i):
    return hashlib.sha256(f"02C-v1/{name}/{i:08d}".encode("ascii")).digest()


def fixtures():
    spec = (REPO / "docs/testing/fixtures-1.0.md").read_text(encoding="utf-8")
    for name, w, h in [("source", 960, 600), ("build-terminal", 960, 600), ("cpu-history", 1486, 948)]:
        data = (REPO / f"desktop/docs/images/fixtures/{name}.png").read_bytes()
        require(data[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack(">II", data[16:24]) == (w, h), name)
        row = next(line for line in spec.splitlines() if "/" + name + ".png)" in line)
        require(hashlib.sha256(data).hexdigest() in row, name + " SHA-256")
    sample = spec.split("**I2 ")[1].split("```text\n")[1].split("```")[0]
    require(hashlib.sha256(sample.encode()).hexdigest() in spec, "I2")
    for name, size in [("F0", 0), ("F1", 4097), ("F2", 16777216), ("F3", 33554432), ("F4", 65536)]:
        digest = hashlib.sha256()
        for offset in range(0, size, 32):
            digest.update(block(name, offset // 32)[:size-offset])
        row = next(line for line in spec.splitlines() if line.startswith("| " + name + " |"))
        require(digest.hexdigest() in row, name)
    pcm = b"".join(struct.pack("<h", (b - 128) * 8) for i in range(3000) for b in block("A1", i))
    require(hashlib.sha256(pcm).hexdigest() in spec, "A1")
    for name in ("L1", "L2", "L3"):
        lost = [i for i in range(1000) if int.from_bytes(block(name, i)[:4], "big") < 85899345]
        require(f"| {name} | {len(lost)} | " + "、".join(map(str, lost[:6])) + " |" in spec, name)
    print("02C-v1 P/T/H, I2, F0-F4, A1 and L1-L3 passed")


if __name__ == "__main__":
    wire.main()
    boundaries()
    fixtures()
