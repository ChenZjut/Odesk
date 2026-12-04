#!/usr/bin/env python3
"""Release compliance gate for Odesk.

Checks repository-level license prerequisites and, when --artifacts is given,
the contents of a release directory. Errors block a release; warnings are
pending items that must be resolved before the release form is finalized.
"""

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DESKTOP_BUILD = ROOT / ".github" / "workflows" / "desktop-build.yml"

REQUIRED_FILES = (
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "desktop/LICENSE",
    "server/LICENSE",
    "web/LICENSE",
    "business/LICENSE",
    "desktop/deps/submodules/minirtc/LICENSE",
)
SHARED_LIBRARIES = {"minirtc.dll", "libminirtc.so", "libminirtc.dylib"}
NOTICE_HINTS = ("license", "notice", "copying")
BINARY_SUFFIXES = {".exe", ".dll", ".so", ".dylib", ".bin", ".node"}


def binary_mentions_business(path: Path) -> bool:
    if path.suffix.lower() not in BINARY_SUFFIXES:
        return False
    try:
        with path.open("rb") as handle:
            data = handle.read(200_000_000).lower()
    except OSError:
        return False
    return b"business/" in data or b"odesk/business" in data


def report(level: str, message: str) -> None:
    print(f"::{level}::{message}")


def check_required_files() -> tuple[list[str], list[str]]:
    errors = []
    warnings = []
    for relative in REQUIRED_FILES:
        path = ROOT / relative
        if not path.is_file():
            errors.append(f"missing required license/notice file: {relative}")

    web_license = ROOT / "web" / "LICENSE"
    if web_license.is_file():
        text = web_license.read_text(encoding="utf-8", errors="replace").upper()
        if "LESSER GENERAL PUBLIC LICENSE" not in text:
            errors.append("web/LICENSE is not the LGPL-3.0 text")

    business_license = ROOT / "business" / "LICENSE"
    if business_license.is_file():
        text = business_license.read_text(encoding="utf-8", errors="replace").lower()
        if "all rights reserved" not in text or "proprietary" not in text:
            warnings.append("business/LICENSE does not look like a proprietary notice")

    return errors, warnings


def check_release_workflow() -> tuple[list[str], list[str]]:
    warnings = []
    if not DESKTOP_BUILD.is_file():
        return [f"missing release workflow: {DESKTOP_BUILD.relative_to(ROOT)}"], warnings
    text = DESKTOP_BUILD.read_text(encoding="utf-8", errors="replace")
    if "MINIRTC_SHARED=true" not in text:
        warnings.append(
            "desktop-build.yml does not enable MINIRTC_SHARED=true yet; "
            "release form must switch MiniRTC to a replaceable shared library"
        )
    return [], warnings


def package_contains_minirtc(path: Path) -> bool | None:
    """Return True/False when the package can be inspected, None when unknown."""
    suffix = path.suffix.lower()
    command = None
    if suffix == ".deb" and shutil.which("dpkg-deb"):
        command = ["dpkg-deb", "-c", str(path)]
    elif suffix == ".zip" and shutil.which("unzip"):
        command = ["unzip", "-l", str(path)]
    elif suffix == ".rpm" and shutil.which("rpm"):
        command = ["rpm", "-qlp", str(path)]
    elif suffix == ".exe" and shutil.which("7z"):
        command = ["7z", "l", str(path)]
    if command is None:
        return None
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=120)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if result.returncode != 0:
        return None
    return "minirtc" in result.stdout.lower()


def check_artifacts(directory: Path, require_shared: bool = True) -> tuple[list[str], list[str]]:
    errors = []
    warnings = []
    if not directory.is_dir():
        return [f"artifact directory does not exist: {directory}"], warnings

    files = [path for path in directory.rglob("*") if path.is_file()]
    if not files:
        return [f"artifact directory is empty: {directory}"], warnings

    names = {path.name.lower() for path in files}
    relative_paths = [path.relative_to(directory).as_posix() for path in files]

    if require_shared:
        has_raw_library = bool(names.intersection(SHARED_LIBRARIES))
        package_results = {
            path: package_contains_minirtc(path)
            for path in files
            if path.suffix.lower() in {".deb", ".zip", ".rpm", ".exe", ".pkg", ".dmg"}
        }
        if not has_raw_library:
            if any(result is True for result in package_results.values()):
                pass
            elif any(result is None for result in package_results.values()):
                warnings.append(
                    "could not verify MiniRTC shared library inside .pkg/.dmg/.exe packages"
                )
            else:
                errors.append(
                    "release artifacts do not contain minirtc.dll/libminirtc.so/libminirtc.dylib"
                )

    if not any(any(hint in name for hint in NOTICE_HINTS) for name in names):
        errors.append("release artifacts do not contain LICENSE/NOTICE files")

    business_artifacts = [
        relative for relative in relative_paths if "business" in relative.lower()
    ]
    if business_artifacts:
        errors.append(
            "release artifacts contain business/ output: " + ", ".join(business_artifacts[:5])
        )

    binary_hits = [
        path.relative_to(directory).as_posix()
        for path in files
        if binary_mentions_business(path)
    ]
    if binary_hits:
        errors.append(
            "release binaries reference business/ paths: " + ", ".join(binary_hits[:5])
        )

    return errors, warnings


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--artifacts", default="", help="release artifact directory to inspect")
    parser.add_argument("--report", default="", help="write the compliance summary to this file")
    parser.add_argument(
        "--component",
        choices=("desktop", "server"),
        default="desktop",
        help="release component; server releases do not bundle MiniRTC",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="treat pending warnings (for example missing shared MiniRTC) as errors",
    )
    args = parser.parse_args()

    errors, warnings = check_required_files()
    if args.component == "desktop":
        workflow_errors, workflow_warnings = check_release_workflow()
        errors.extend(workflow_errors)
        warnings.extend(workflow_warnings)

    if args.artifacts:
        artifact_errors, artifact_warnings = check_artifacts(
            Path(args.artifacts), require_shared=args.component == "desktop"
        )
        errors.extend(artifact_errors)
        warnings.extend(artifact_warnings)

    for message in errors:
        report("error", message)
    for message in warnings:
        report("warning", message)

    summary = [
        "Release compliance check",
        f"errors: {len(errors)}",
        f"warnings: {len(warnings)}",
    ]
    summary.extend(f"- error: {message}" for message in errors)
    summary.extend(f"- warning: {message}" for message in warnings)
    if args.report:
        Path(args.report).write_text("\n".join(summary) + "\n", encoding="utf-8")

    print(f"release-compliance: {len(errors)} error(s), {len(warnings)} warning(s)")
    if errors or (args.strict and warnings):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
