"""Fetch the pinned 04C C ABI probe only. Print the SDK root, never download at startup."""
import argparse
import hashlib
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

WIN = "9b7b0bc1446af329290adccde2bc17034991b09ec23321e64115ac8fd9330e52"
SOURCE = "237bef682765b9cdc455b705618e2bae9468bb68673ce5c4b1c510dad978beff"
BASE = "https://github.com/paullouisageneau/libdatachannel/releases/download/v0.25.0/"
ROOT = Path(__file__).resolve().parents[1] / "build/channel"


def prepare(archive, windows):
    name = "libdatachannel-v0.25.0" + ("-windows-x64" if windows else "")
    digest = WIN if windows else SOURCE
    ROOT.mkdir(exist_ok=True, parents=True)
    out = ROOT / digest
    with tempfile.TemporaryDirectory(dir=ROOT) as work:
        tmp = Path(work)
        if not archive:
            archive = tmp / "source.zip"
            with urllib.request.urlopen(BASE + name + ".zip", timeout=90) as src, archive.open("wb") as dest:
                shutil.copyfileobj(src, dest)
        with archive.open("rb") as src:
            check = hashlib.sha256()
            for chunk in iter(lambda: src.read(1048576), b""):
                check.update(chunk)
        if check.hexdigest() != digest:
            raise ValueError("unexpected DataChannel input")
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
                flags = ["-DNO_WEBSOCKET=ON", "-DNO_MEDIA=ON", "-DNO_EXAMPLES=ON", "-DNO_TESTS=ON",
                         "-DCMAKE_BUILD_TYPE=Release", "-DCMAKE_POLICY_VERSION_MINIMUM=3.5",
                         "-DCMAKE_INSTALL_PREFIX=" + str(sdk), "-DCMAKE_INSTALL_LIBDIR=lib"]
                if sys.platform == "darwin":
                    flags += ["-DCMAKE_OSX_DEPLOYMENT_TARGET=13.0", "-DOPENSSL_ROOT_DIR=" +
                              subprocess.check_output(["brew", "--prefix", "openssl@3"], text=True).strip()]
                for args in (["-S", src, "-B", tmp / "obj", *flags],
                             ["--build", tmp / "obj", "-j", "3"], ["--install", tmp / "obj"]):
                    subprocess.run(["cmake", *args], check=True, stdout=sys.stderr)
                shutil.copyfile(src / "LICENSE", sdk / "LICENSE")
        if not (sdk / "include/rtc/rtc.h").is_file():
            raise ValueError("missing C API")
        out.mkdir(exist_ok=True)
        shutil.copytree(sdk, out, dirs_exist_ok=True)
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path)
    opts = parser.parse_args()
    print(prepare(opts.archive, os.name == "nt").as_posix())
