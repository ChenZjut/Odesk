"""Read actual arm64 deployment targets, including every Mach-O archive member."""
from collections import Counter
import mmap
import struct


def minimum(data, start, end):
    if start + 32 > end:
        raise ValueError("missing Mach-O header")
    magic, cpu, _, _, count, size = struct.unpack_from("<6I", data, start)
    if magic != 0xfeedfacf or cpu != 0x0100000c:
        raise ValueError("expected arm64 Mach-O")
    cursor = start + 32
    limit = cursor + size
    if limit > end:
        raise ValueError("load commands exceed object")
    result = None
    for _ in range(count):
        if cursor + 8 > limit:
            raise ValueError("truncated command")
        command, length = struct.unpack_from("<2I", data, cursor)
        if length < 8 or cursor + length > limit:
            raise ValueError("invalid load command")
        if command in (0x32, 0x24):  # LC_BUILD_VERSION / LC_VERSION_MIN_MACOSX
            if length < (24 if command == 0x32 else 16) or result is not None:
                raise ValueError("ambiguous deployment target")
            platform, version = struct.unpack_from("<2I", data, cursor + 8)
            if command == 0x32 and platform != 1:
                raise ValueError("not a macOS object")
            result = version if command == 0x32 else platform
        cursor += length
    if cursor != limit or not result:
        raise ValueError("unknown deployment target")
    return result


def inspect(path, major):
    versions = Counter()
    with path.open("rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as data:
        if data[:8] == b"!<arch>\n":
            pos = 8
            while pos < len(data):
                header = data[pos:pos + 60]
                if header[58:] != b"`\n":
                    raise ValueError("invalid ar member")
                name = header[:16].strip()
                start = pos + 60
                end = start + int(header[48:58])
                if end > len(data) or end <= start:
                    raise ValueError("invalid ar length")
                if name.startswith(b"#1/"):
                    length = int(name[3:])
                    name = data[start:start + length].rstrip(b"\0")
                    start += length
                if not name.startswith(b"__.SYMDEF"):
                    versions[minimum(data, start, end)] += 1
                pos = end + (end % 2)
        else:
            versions[minimum(data, 0, len(data))] += 1
    if not versions or max(versions) > major << 16:
        raise ValueError(f"{path.name}: minOS exceeds macOS {major}.0: {versions}")
    return {f"{v >> 16}.{(v >> 8) & 255}.{v & 255}": n for v, n in sorted(versions.items())}
