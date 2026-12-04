#!/usr/bin/env python3
"""Dependency license audit.

Rules:
- business/ is proprietary: only MIT/Apache-2.0/BSD/BSL/ISC are allowed.
  Disallowed licenses are errors and block the workflow.
- desktop/ is GPL-3.0: GPL/LGPL deps are compatible; AGPL and unknown need review.
- server/ and web/ are LGPL-3.0: AGPL is not allowed; other copyleft needs review.
"""

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BUSINESS = ROOT / "business"
DESKTOP = ROOT / "desktop"
SERVER = ROOT / "server"
WEB = ROOT / "web"
LOCK = DESKTOP / "xmake-requires.lock"

LICENSE_FILES = ("LICENSE", "LICENSE.txt", "LICENSE.md", "COPYING", "COPYING.txt")
BUSINESS_ALLOWED = {"MIT", "Apache", "BSD", "BSL", "ISC"}
BUSINESS_BLOCKED = {"GPL", "AGPL", "LGPL", "MPL", "CeCILL", "UNKNOWN"}
OPEN_COPYLEFT_REVIEW = {"AGPL", "GPL", "UNKNOWN"}


def detect_license(text: str) -> str:
    upper = text.upper()
    if "AFFERO GENERAL PUBLIC LICENSE" in upper:
        return "AGPL"
    if "LESSER GENERAL PUBLIC LICENSE" in upper:
        return "LGPL"
    if "GNU GENERAL PUBLIC LICENSE" in upper:
        return "GPL"
    if "APACHE LICENSE" in upper:
        return "Apache"
    if "BOOST SOFTWARE LICENSE" in upper:
        return "BSL"
    if "MOZILLA PUBLIC LICENSE" in upper:
        return "MPL"
    if "CECILL" in upper:
        return "CeCILL"
    if "MIT LICENSE" in upper or "PERMISSION IS HEREBY GRANTED, FREE OF CHARGE" in upper:
        return "MIT"
    if "ISC" in upper and "PERMISSION TO USE, COPY, MODIFY" in upper:
        return "ISC"
    if "BSD" in upper and "REDISTRIBUTION" in upper:
        return "BSD"
    if "REDISTRIBUTION AND USE IN SOURCE AND BINARY FORMS" in upper:
        return "BSD"
    return "UNKNOWN"


def read_license(directory: Path) -> str:
    for name in LICENSE_FILES:
        path = directory / name
        if path.is_file():
            return detect_license(path.read_text(encoding="utf-8", errors="replace")[:200_000])
    return "UNKNOWN"


def go_mod_requires() -> list[str]:
    go_mod = BUSINESS / "go.mod"
    if not go_mod.is_file():
        return []
    requires = []
    in_block = False
    for line in go_mod.read_text(encoding="utf-8", errors="replace").splitlines():
        stripped = line.strip()
        if stripped.startswith("require ("):
            in_block = True
            continue
        if in_block and stripped == ")":
            in_block = False
            continue
        if in_block and stripped and not stripped.startswith("//"):
            requires.append(stripped.split()[0])
        elif stripped.startswith("require ") and not stripped.startswith("require ("):
            requires.append(stripped.split()[1])
    return requires


def go_modules():
    go_mod = BUSINESS / "go.mod"
    if not go_mod.is_file():
        return []
    requires = go_mod_requires()
    try:
        result = subprocess.run(
            ["go", "list", "-m", "-json", "all"],
            cwd=BUSINESS,
            capture_output=True,
            text=True,
            timeout=180,
        )
    except (FileNotFoundError, subprocess.TimeoutExpired) as exc:
        if requires:
            print(f"::warning::business: cannot run go list -m ({exc}); {len(requires)} module(s) need manual review")
        return [{"Path": name, "Dir": None} for name in requires]
    if result.returncode != 0:
        if requires:
            print("::warning::business: go list -m failed; modules need manual review")
            print(result.stderr.strip())
        return [{"Path": name, "Dir": None} for name in requires]

    modules = []
    decoder = json.JSONDecoder()
    text = result.stdout
    index = 0
    while index < len(text):
        while index < len(text) and text[index].isspace():
            index += 1
        if index >= len(text):
            break
        try:
            item, index = decoder.raw_decode(text, index)
        except json.JSONDecodeError:
            break
        if not item.get("Main"):
            modules.append(item)
    return modules


def audit_business() -> list[str]:
    errors = []
    modules = go_modules()
    if not modules:
        print("[OK] business: no third-party Go modules")
        return errors

    for module in modules:
        name = module.get("Path", "<unknown>")
        directory = module.get("Dir")
        license_type = read_license(Path(directory)) if directory else "UNKNOWN"
        if license_type not in BUSINESS_ALLOWED:
            message = (
                f"business dependency {name} uses {license_type}; "
                "only MIT/Apache-2.0/BSD/BSL/ISC are allowed"
            )
            errors.append(message)
            print(f"::error::{message}")
        else:
            print(f"[OK] business dependency {name}: {license_type}")
    return errors


def lock_packages(path: Path) -> list[str]:
    if not path.is_file():
        return []
    names = set()
    pattern = re.compile(r'^\s*\["(.+?)"\]\s*=\s*\{')
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        match = pattern.match(line)
        if not match:
            continue
        key = match.group(1).split("#", 1)[0].strip()
        if "|" in key:
            continue
        name = key.split(" ", 1)[0].split("~", 1)[0]
        if name:
            names.add(name)
    return sorted(names)


def scan_license_tree(base: Path, label: str) -> list[str]:
    warnings = []
    if not base.is_dir():
        return warnings
    seen = set()
    for path in base.rglob("*"):
        if not path.is_file() or path.name not in LICENSE_FILES:
            continue
        if any(part in {".git", "build", ".xmake", "node_modules"} for part in path.parts):
            continue
        license_type = detect_license(path.read_text(encoding="utf-8", errors="replace")[:200_000])
        key = (path.parent.as_posix(), license_type)
        if key in seen:
            continue
        seen.add(key)
        relative = path.relative_to(ROOT).as_posix()
        if license_type in OPEN_COPYLEFT_REVIEW:
            message = f"{label} dependency license {license_type} at {relative} needs review"
            warnings.append(message)
            print(f"::warning::{message}")
        else:
            print(f"[OK] {label}: {license_type} at {relative}")
    return warnings


def audit_desktop() -> list[str]:
    warnings = []
    packages = lock_packages(LOCK)
    if packages:
        print(f"[INFO] desktop: {len(packages)} locked package(s): {', '.join(packages)}")
        print("[INFO] desktop: licenses are not recorded in xmake-requires.lock; verify each xmake-repo manifest")
    warnings.extend(scan_license_tree(DESKTOP / "deps", "desktop"))
    return warnings


def audit_server() -> list[str]:
    warnings = []
    if not (SERVER / "xmake-requires.lock").is_file():
        message = "server has no xmake-requires.lock; package licenses need manifest review"
        warnings.append(message)
        print(f"::warning::{message}")
    warnings.extend(scan_license_tree(SERVER / "thirdparty", "server"))
    return warnings


def audit_web() -> list[str]:
    warnings = []
    lock = WEB / "package-lock.json"
    if not lock.is_file():
        message = "web has no package-lock.json; npm dependency licenses need review"
        warnings.append(message)
        print(f"::warning::{message}")
        return warnings

    try:
        data = json.loads(lock.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        return [f"web package-lock.json cannot be parsed: {exc}"]

    counts = {}
    for name, meta in data.get("packages", {}).items():
        if not name:
            continue
        license_value = meta.get("license")
        if isinstance(license_value, list):
            license_value = " OR ".join(str(item) for item in license_value)
        license_value = str(license_value or "UNKNOWN")
        counts[license_value] = counts.get(license_value, 0) + 1
        if any(token in license_value.upper() for token in ("GPL", "AGPL", "UNLICENSED", "UNKNOWN")):
            message = f"web dependency {name} uses {license_value}; review required"
            warnings.append(message)
            print(f"::warning::{message}")

    summary = ", ".join(f"{name}={count}" for name, count in sorted(counts.items()))
    print(f"[INFO] web: {len(data.get('packages', {})) - 1} packages ({summary})")
    return warnings


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--report", default="", help="write the audit summary to this file")
    parser.add_argument("--strict", action="store_true", help="exit non-zero on warnings")
    args = parser.parse_args()

    print("Dependency license audit")
    errors = audit_business()
    warnings = []
    warnings.extend(audit_desktop())
    warnings.extend(audit_server())
    warnings.extend(audit_web())

    summary = [
        "Dependency license audit",
        f"errors: {len(errors)}",
        f"warnings: {len(warnings)}",
    ]
    summary.extend(f"- error: {message}" for message in errors)
    summary.extend(f"- warning: {message}" for message in warnings)
    if args.report:
        Path(args.report).write_text("\n".join(summary) + "\n", encoding="utf-8")

    print(f"deps-license-check: {len(errors)} error(s), {len(warnings)} warning(s)")
    if errors or (args.strict and warnings):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
