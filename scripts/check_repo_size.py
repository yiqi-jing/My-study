#!/usr/bin/env python3
"""Repository size guard.

GitHub rejects files larger than 100 MB and warns at 50 MB.
This script reads tracked (or staged) files and fails before such a blob
is committed.  It is intentionally dependency-free so it also runs in
Git Bash on Windows.
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

WARN_MB = 50
HARD_MB = 100
REPO_SOFT_GB = 1.0


def git(args: list[str]) -> bytes:
    return subprocess.run(["git", *args], stdout=subprocess.PIPE, check=True).stdout


def list_files(staged: bool) -> list[str]:
    if staged:
        args = ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"]
    else:
        args = ["-c", "core.quotepath=false", "ls-files", "-z"]
    return [x for x in git(args).decode("utf-8", "surrogateescape").split("\0") if x]


def main() -> int:
    parser = argparse.ArgumentParser(description="Check for GitHub size limit violations")
    parser.add_argument("--staged", action="store_true", help="check files staged for the next commit")
    args = parser.parse_args()

    root = Path(git(["rev-parse", "--show-toplevel"]).decode().strip())
    files = list_files(args.staged)
    entries = []
    for name in files:
        p = root / name
        if p.is_file():
            entries.append((p.stat().st_size, name))
    entries.sort(reverse=True)
    total = sum(size for size, _ in entries)

    print(f"Checked {len(entries)} files, total {total / 1048576:.1f} MB")
    print("Largest files:")
    for size, name in entries[:10]:
        print(f"  {size / 1048576:7.1f} MB  {name}")

    bad = [(size, name) for size, name in entries if size >= HARD_MB * 1048576]
    warn = [(size, name) for size, name in entries if WARN_MB * 1048576 <= size < HARD_MB * 1048576]
    for size, name in warn:
        print(f"WARNING: {name} is {size / 1048576:.1f} MB (GitHub warns above {WARN_MB} MB)")
    for size, name in bad:
        print(f"ERROR: {name} is {size / 1048576:.1f} MB (GitHub rejects files above {HARD_MB} MB)")
    if total > REPO_SOFT_GB * 1024 ** 3:
        print(f"ERROR: checked tree is {total / 1024 ** 3:.2f} GB (GitHub recommends staying below {REPO_SOFT_GB} GB)")
        bad.append((total, "<total>"))
    if bad:
        print("Use assets/ or Git LFS for required large data; add generated files to .gitignore.")
        return 1
    print("OK: repo size guard passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
