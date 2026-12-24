"""Build server update bundles from the two Linux CI artifacts, never a live deployment."""
from pathlib import Path
import runpy
import shutil
import tempfile
import zipfile


def package(root):
    dist = root / "dist"
    worker = runpy.run_path(str(root / "updater/odesk-update.py"))
    scripts = ["install-linux.py", "odesk-update.py"]
    common = ["SERVER-LICENSE", "REPOSITORY-LICENSE", "THIRD_PARTY_NOTICES.md",
              "SOURCE_OFFER.txt", *scripts]
    for name in scripts:
        shutil.copyfile(root / "updater" / name, dist / name)
    for arch in ("amd64", "arm64"):
        binary = dist / ("odesk_server-linux-" + arch)
        bundle = dist / (binary.name + ".zip")
        if not binary.stat().st_size:
            raise ValueError("Empty server binary")
        with zipfile.ZipFile(bundle, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.write(binary, "odesk_server")
            for path in sorted((root / "src/admin/web").iterdir()):
                if path.is_file():
                    archive.write(path, "admin/" + path.name)
            archive.write(root / "docker/generate_certs.sh", "generate_certs.sh")
            for name in common:
                archive.write(dist / name, name)
        if bundle.stat().st_size > worker["MAX_PACKAGE"]:
            raise ValueError("Update ZIP exceeds worker limit")
        with tempfile.TemporaryDirectory() as folder:
            worker["unpack"](bundle, Path(folder), "odesk_server")
    with zipfile.ZipFile(dist / "odesk-compose.zip", "w", zipfile.ZIP_DEFLATED) as archive:
        for name in [*common, "compose.yaml", "env.example"]:
            archive.write(dist / name, name)
        archive.write(root / "compose.update.yaml", "compose.update.yaml")


if __name__ == "__main__":
    package(Path(__file__).resolve().parents[1])
