"""Fetch the pinned 04C C ABI probe only. Print the SDK root, never download at startup."""
import argparse
import hashlib
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

WIN = "9b7b0bc1446af329290adccde2bc17034991b09ec23321e64115ac8fd9330e52"
SOURCE = "237bef682765b9cdc455b705618e2bae9468bb68673ce5c4b1c510dad978beff"
BASE = "https://github.com/paullouisageneau/libdatachannel/releases/download/v0.25.0/"
ROOT = Path(__file__).resolve().parents[1] / "build/channel"
OPENSSL = "openssl-3.5.10"
OPENSSL_SHA256 = "809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03"


def verified(archive, digest, tmp, url):
    if not archive:
        archive = tmp / url.rsplit("/", 1)[1]
        with urllib.request.urlopen(url, timeout=90) as src, archive.open("wb") as dest:
            shutil.copyfileobj(src, dest)
    with archive.open("rb") as src:
        check = hashlib.sha256()
        for chunk in iter(lambda: src.read(1048576), b""):
            check.update(chunk)
    if check.hexdigest() != digest:
        raise ValueError("unexpected channel dependency digest")
    return archive


def mac_tls(tmp, archive):
    # The runner's Homebrew libraries can require the runner OS, even with a 13.0 link target.
    url = f"https://github.com/openssl/openssl/releases/download/{OPENSSL}/{OPENSSL}.tar.gz"
    with tarfile.open(verified(archive, OPENSSL_SHA256, tmp, url), "r:gz") as tar:
        tar.extractall(tmp, filter="data")
    src = tmp / OPENSSL
    env = dict(os.environ, MACOSX_DEPLOYMENT_TARGET="13.0")
    subprocess.run(["perl", "Configure", "darwin64-arm64-cc", "no-shared", "no-module", "no-tests",
                    "-mmacosx-version-min=13.0"], cwd=src, env=env, stdout=sys.stderr, check=True)
    subprocess.run(["make", "-s", "-j", "3", "build_libs"], cwd=src, env=env, stdout=sys.stderr, check=True)
    (src / "lib").mkdir(exist_ok=True)
    for name in ("libssl.a", "libcrypto.a"):
        (src / "lib" / name).symlink_to(src / name)
    return src


def prepare(archive, windows, openssl_archive=None):
    name = "libdatachannel-v0.25.0" + ("-windows-x64" if windows else "")
    digest = WIN if windows else SOURCE
    ROOT.mkdir(exist_ok=True, parents=True)
    out = ROOT / digest
    with tempfile.TemporaryDirectory(dir=ROOT) as work:
        tmp = Path(work)
        archive = verified(archive, digest, tmp, BASE + name + ".zip")
        with zipfile.ZipFile(archive) as z:
            if windows:
                for item in z.namelist():
                    if item.startswith(name + "/") and (item.endswith((".dll", ".lib", ".h", ".txt", "/LICENSE"))):
                        z.extract(item, tmp)
                sdk = tmp / name
            else:
                src = tmp / "src"
                for item in z.namelist():
                    if not item.startswith(("examples/", "test/", "deps/json/")):
                        z.extract(item, src)
                sdk = tmp / "sdk"
                flags = ["-DNO_WEBSOCKET=ON", "-DNO_MEDIA=OFF", "-DNO_EXAMPLES=ON", "-DNO_TESTS=ON",
                         "-DCMAKE_BUILD_TYPE=Release", "-DCMAKE_POLICY_VERSION_MINIMUM=3.5",
                         "-DCMAKE_INSTALL_PREFIX=" + str(sdk), "-DCMAKE_INSTALL_LIBDIR=lib"]
                if sys.platform == "darwin":
                    tls = mac_tls(tmp, openssl_archive)
                    flags += ["-DCMAKE_OSX_DEPLOYMENT_TARGET=13.0", "-DOPENSSL_USE_STATIC_LIBS=TRUE",
                              "-DOPENSSL_ROOT_DIR=" + str(tls), "-DOPENSSL_INCLUDE_DIR=" + str(tls / "include")]
                for args in (["-S", src, "-B", tmp / "obj", *flags],
                             ["--build", tmp / "obj", "-j", "3"], ["--install", tmp / "obj"]):
                    subprocess.run(["cmake", *args], check=True, stdout=sys.stderr)
                shutil.copyfile(src / "LICENSE", sdk / "LICENSE")
                if sys.platform == "darwin":
                    from macos import inspect
                    dylib = sdk / "lib/libdatachannel.dylib"
                    deps = subprocess.check_output(["otool", "-L", dylib], text=True)
                    if "libssl." in deps or "libcrypto." in deps:
                        raise ValueError("unexpected dynamically linked TLS dependency")
                    print("04C channel minOS", inspect(dylib, 13), file=sys.stderr)
                    shutil.copyfile(tls / "LICENSE.txt", sdk / "OpenSSL-LICENSE.txt")
        if not (sdk / "include/rtc/rtc.h").is_file():
            raise ValueError("missing C API")
        out.mkdir(exist_ok=True)
        shutil.copytree(sdk, out, dirs_exist_ok=True)
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path)
    parser.add_argument("--openssl-archive", type=Path)
    opts = parser.parse_args()
    print(prepare(opts.archive, os.name == "nt", opts.openssl_archive).as_posix())
