"""Materialize the pinned scalar source set for an isolated codec check."""
import argparse
import json
from pathlib import Path
import re
import tarfile
import tempfile
import urllib.request
from sdk import ROOT, sha256

LOCK = json.loads((ROOT / "openh264.lock.json").read_text(encoding="utf-8"))


def prepare(archive, dest):
    prefix = "openh264-" + LOCK["version"] + "/"
    with tarfile.open(archive, "r:gz") as package:
        def read(name):
            member = package.getmember(prefix + name)
            if not member.isfile():
                raise ValueError(name)
            return package.extractfile(member).read()

        expected = set()
        for mod in ("common", "processing", "encoder", "decoder"):
            base = "codec/" + mod + "/"
            manifest = read(base + "meson.build").decode().split("cpp_sources = [", 1)[1].split("]", 1)[0]
            expected.update(base + s for s in re.findall(r"'([\w/]+\.cpp)'", manifest))
        if len(expected) != 86:
            raise ValueError("unexpected OpenH264 source set")
        files = expected | {"LICENSE"}
        for member in package:
            if member.name.startswith(prefix + "codec/") and member.name.endswith((".h", ".hpp", ".inl")):
                files.add(member.name[len(prefix):])
        for name in sorted(files):
            if not re.fullmatch(r"[\w./-]+", name) or ".." in name or name.startswith("/"):
                raise ValueError(name)
            data = read(name)
            output = dest / name
            output.parent.mkdir(exist_ok=True, parents=True)
            if not output.exists() or output.read_bytes() != data:
                output.write_bytes(data)
        if {p.relative_to(dest).as_posix() for p in dest.rglob("*.cpp")} != expected:
            raise ValueError("unexpected cached OpenH264 sources")
        if sha256(dest / "LICENSE") != LOCK["license_sha256"]:
            raise ValueError("OpenH264 license mismatch")
        return len(expected)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path)
    args = parser.parse_args()
    out = ROOT / "build" / "openh264"
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        archive = args.archive
        if not archive:
            archive = Path(tmp) / "source.tar.gz"
            urllib.request.urlretrieve(LOCK["url"], archive)
        if sha256(archive) != LOCK["archive_sha256"]:
            raise ValueError("OpenH264 archive digest mismatch")
        count = prepare(archive, out)
    print(f"OpenH264 {LOCK['version']} verified {count} sources and LICENSE")


if __name__ == "__main__":
    main()
