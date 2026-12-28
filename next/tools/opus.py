"""Prepare the portable float build, without tests, assembly or optional models."""
import hashlib
import pathlib
import re
import tarfile
import urllib.request

root = pathlib.Path(__file__).resolve().parents[1] / "build"
root.mkdir(exist_ok=True)
archive = root / "opus-1.5.2.tar.gz"
if not archive.exists():
    with urllib.request.urlopen("https://downloads.xiph.org/releases/opus/" + archive.name, timeout=90) as r:
        data = r.read()
else:
    data = archive.read_bytes()
if hashlib.sha256(data).hexdigest() != "65c1d2f78b9f2fb20082c38cbe47c951ad5839345876e46941612ee87f9a7ce1":
    raise ValueError("Opus source checksum mismatch")
if not archive.exists():
    archive.write_bytes(data)
source = root / "opus-1.5.2"
with tarfile.open(archive) as tar:
    for entry in tar:
        path = pathlib.PurePosixPath(entry.name)
        if entry.isfile() and path.parts[0] == source.name and ".." not in path.parts:
            dest = root / path
            if root.resolve() not in dest.resolve().parents:
                raise ValueError("bad source path")
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(tar.extractfile(entry).read())

files = []
for part in ("opus", "silk", "celt"):
    make = (source / (part + "_sources.mk")).read_text().replace("\\\n", " ")
    for line in make.splitlines():
        if re.match(r"^(OPUS|SILK|CELT)_SOURCES(_FLOAT)? =", line):
            files.extend(line.split("=")[1].split())
if len(files) < 100 or not all(f.endswith(".c") and (source / f).is_file() for f in files):
    raise ValueError("unexpected source list")
(source / "portable.lua").write_text('''target("speech")
    set_kind("static")
    set_languages("c11")
    set_warnings("none")
    add_defines("OPUS_BUILD","USE_ALLOCA")
    if is_plat("linux", "macosx") then add_defines("HAVE_ALLOCA_H") end
    add_includedirs("include", {public=true})
    add_includedirs(".","silk","silk/float","celt")
''' + "".join('    add_files("' + f + '")\n' for f in files) + 'target_end()\n')
print("Opus 1.5.2", len(files), "portable sources, see", source / "COPYING")
