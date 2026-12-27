"""Prepare a pinned, test-only input. Never run at app startup."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import tarfile
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
LOCK = json.loads((ROOT / "webrtc.lock.json").read_text(encoding="utf-8"))


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as src:
        for chunk in iter(lambda: src.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def wanted(name):
    parts = name.split("/")
    if parts[0] != "webrtc" or any(not p or p in (".", "..") or ":" in p or "\\" in p for p in parts):
        return False
    if name in ("webrtc/VERSIONS", "webrtc/NOTICE", "webrtc/DEPS",
                "webrtc/lib/libwebrtc.a", "webrtc/lib/webrtc.lib"):
        return True
    # Omit foreign sysroots, symlinks, build tools and unrelated third-party trees.
    if not name.startswith("webrtc/include/"):
        return False
    if parts[2] == "third_party" and not name.startswith("webrtc/include/third_party/abseil-cpp/"):
        return False
    return parts[2] not in ("build", "buildtools") and name.endswith((".h", ".inc"))


def unpack(src, dest):
    def save(name, stream):
        target = dest / name
        target.parent.mkdir(exist_ok=True, parents=True)
        with stream, target.open("xb") as out:
            shutil.copyfileobj(stream, out)
    if zipfile.is_zipfile(src):
        with zipfile.ZipFile(src) as z:
            for item in z.infolist():
                if not item.is_dir() and wanted(item.filename):
                    save(item.filename, z.open(item))
    else:
        with tarfile.open(src, "r:gz") as tar:
            for item in tar:
                if item.isfile() and wanted(item.name):
                    save(item.name, tar.extractfile(item))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=LOCK["assets"])
    parser.add_argument("--archive", type=Path, help="already downloaded SDK archive")
    args = parser.parse_args()
    name, digest = LOCK["assets"][args.target]
    out = ROOT / "build" / "sdk" / args.target
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        archive = args.archive
        if not archive:
            url = "https://github.com/shiguredo-webrtc-build/webrtc-build/releases/download/"
            archive = Path(tmp) / name
            with urllib.request.urlopen(url + LOCK["build"] + "/" + name, timeout=120) as src:
                with archive.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
        if sha256(archive) != digest:
            raise RuntimeError(f"Unexpected SDK digest for {args.target}")
        base = out / digest
        if not base.exists():
            unpack(archive, Path(tmp))
            (Path(tmp) / "webrtc").rename(base)
        versions = (base / "VERSIONS").read_text(encoding="utf-8").splitlines()
        if "WEBRTC_COMMIT=" + LOCK["src"] not in versions:
            raise RuntimeError("WebRTC source revision mismatch")
        lib = base / "lib" / ("webrtc.lib" if args.target.startswith("windows") else "libwebrtc.a")
        metadata = {p.name: sha256(p) for p in [lib, base / "NOTICE", base / "DEPS", base / "VERSIONS"]}
        if metadata[lib.name] != LOCK["libraries"][args.target]:
            raise RuntimeError("Unexpected static library digest")
        metadata.update(archive=digest, target=args.target, source=LOCK["src"], recipe=LOCK["recipe"])
        (out / "sdk.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
        print(base)


if __name__ == "__main__":
    main()
