#!/usr/bin/env python3
"""Fail if xmake configuration changes the committed dependency lock.

Run this on every supported platform. If the current platform has no lock entry
yet, the first configure appends it and this check fails, prompting you to commit
the updated xmake-requires.lock.
"""

import hashlib
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / "xmake-requires.lock"


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


before = sha256(LOCK)
result = subprocess.run(["xmake", "f", "-y", *sys.argv[1:]], cwd=ROOT)
if result.returncode != 0:
    sys.exit(result.returncode)

if sha256(LOCK) != before:
    print("xmake-requires.lock changed during configure; commit the updated lock file.")
    sys.exit(1)

print("xmake-requires.lock is up to date.")
