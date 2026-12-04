#!/usr/bin/env python3
"""Fail when desktop/server/web build files or source imports reference business/.

The desktop client is a GPL-3.0 derivative of CrossDesk, and server/web are
LGPL-3.0. The business service is proprietary and may only communicate with
them over HTTP or messages. Any build-time path, include or import reference is
a license-boundary violation.
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TARGETS = ("desktop", "server", "web")
EXCLUDED_PARTS = {
    ".git",
    ".xmake",
    ".runtime",
    ".tools",
    ".deps",
    ".objs",
    "build",
    "dist",
    "node_modules",
}

# Match "business/" or "business\" as a path segment, not business_reporter.
PATH_PATTERN = re.compile(r"(?<![A-Za-z0-9_])business[\\/]")
INCLUDE_PATTERN = re.compile(r"#\s*include\s*[<\"][^>\"]*business[\\/]")
SOURCE_IMPORT_PATTERN = re.compile(
    r"\b(?:#\s*include|import|require|from|export)\b[^\n]*business[\\/]",
    re.IGNORECASE,
)
GO_IMPORT_LINE_PATTERN = re.compile(r"^\s*[\"'][^\"']*business[\\/][^\"']*[\"']\s*$")

BUILD_GLOBS = {
    "desktop": (
        "xmake.lua",
        "xmake/**/*.lua",
        "apps/**/xmake.lua",
        "apps/**/CMakeLists.txt",
        "apps/**/*.cmake",
        "deps/**/xmake.lua",
        "deps/**/CMakeLists.txt",
        "deps/**/*.cmake",
    ),
    "server": (
        "xmake.lua",
        "**/xmake.lua",
        "**/CMakeLists.txt",
        "**/*.cmake",
        "docker/**/*",
        "compose*.yml",
        "compose*.yaml",
        "Dockerfile*",
        "go.mod",
        "go.sum",
    ),
    "web": (
        "package.json",
        "vite.config.*",
        "tsconfig*.json",
        "*.config.*",
    ),
}

SOURCE_EXTENSIONS = {
    ".c",
    ".cc",
    ".cpp",
    ".cxx",
    ".h",
    ".hh",
    ".hpp",
    ".m",
    ".mm",
    ".go",
    ".rs",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
}
SOURCE_GLOBS = {
    "desktop": ("apps/**/*", "src/**/*"),
    "server": ("src/**/*", "tests/**/*"),
    "web": ("src/**/*", "scripts/**/*"),
}


def is_excluded(path: Path) -> bool:
    return any(part in EXCLUDED_PARTS for part in path.parts)


def build_files():
    seen = set()
    for target in TARGETS:
        base = ROOT / target
        if not base.is_dir():
            continue
        for pattern in BUILD_GLOBS[target]:
            for path in base.glob(pattern):
                if not path.is_file() or is_excluded(path.relative_to(ROOT)):
                    continue
                resolved = path.resolve()
                if resolved in seen:
                    continue
                seen.add(resolved)
                yield path


def source_files():
    seen = set()
    for target in TARGETS:
        base = ROOT / target
        if not base.is_dir():
            continue
        for pattern in SOURCE_GLOBS[target]:
            for path in base.glob(pattern):
                if not path.is_file() or path.suffix.lower() not in SOURCE_EXTENSIONS:
                    continue
                relative = path.relative_to(ROOT)
                if is_excluded(relative):
                    continue
                resolved = path.resolve()
                if resolved in seen:
                    continue
                seen.add(resolved)
                yield path


def main() -> int:
    violations = []
    for path in sorted(build_files()):
        try:
            lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError as exc:
            print(f"::warning file={path}::cannot read build file: {exc}")
            continue
        for number, line in enumerate(lines, start=1):
            if PATH_PATTERN.search(line) or INCLUDE_PATTERN.search(line):
                relative = path.relative_to(ROOT).as_posix()
                violations.append((relative, number, line.strip()))

    for path in sorted(source_files()):
        try:
            lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError as exc:
            print(f"::warning file={path}::cannot read source file: {exc}")
            continue
        for number, line in enumerate(lines, start=1):
            if SOURCE_IMPORT_PATTERN.search(line) or GO_IMPORT_LINE_PATTERN.search(line):
                relative = path.relative_to(ROOT).as_posix()
                violations.append((relative, number, line.strip()))

    if violations:
        for relative, number, line in violations:
            print(
                f"::error file={relative},line={number}::license boundary: "
                "desktop/server/web must not link or include business/; "
                f"use HTTP/message boundaries instead: {line}"
            )
        print(f"license-boundary: {len(violations)} violation(s) found.")
        return 1

    print("license-boundary: no build-time or source import references to business/ found.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
