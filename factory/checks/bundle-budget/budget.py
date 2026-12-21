#!/usr/bin/env python3
"""Bundle budget: gzipped size of built .js/.css against a KiB budget."""
import argparse
import gzip
import os
import json
import subprocess
import sys
import time

START = time.monotonic()


def emit(status, summary, findings=(), checked=None, not_checked=()):
    out = {
        "format": "ql-check-result/v1",
        "status": status,
        "summary": summary[:300],
        "durationMs": int((time.monotonic() - START) * 1000),
        "findings": list(findings),
    }
    if checked is not None:
        out["checked"] = checked
    if not_checked:
        out["notChecked"] = list(not_checked)[:200]
    print(json.dumps(out))
    sys.exit(0)


def changed_files(worktree, since):
    """Tracked changes since `since` plus untracked files, repo-relative."""
    names = set()
    for args in (["git", "diff", "--name-only", "--diff-filter=ACMR", since], ["git", "ls-files", "--others", "--exclude-standard"]):
        res = subprocess.run(args, cwd=worktree, capture_output=True, text=True)
        if res.returncode != 0:
            return None
        names.update(line for line in res.stdout.splitlines() if line)
    return sorted(names)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", required=True)
    ap.add_argument("--dir", default="dist")
    ap.add_argument("--max-kb", type=float, default=250)
    a = ap.parse_args()
    root = os.path.realpath(os.path.join(a.worktree, a.dir))
    if not root.startswith(os.path.realpath(a.worktree) + os.sep) or not os.path.isdir(root):
        emit("unavailable", f"No build output at {a.dir}: build the project first.")
    sizes = []
    for base, _, files in os.walk(root):
        for name in files:
            if name.endswith((".js", ".mjs", ".css")) and not name.endswith(".map"):
                path = os.path.join(base, name)
                with open(path, "rb") as fh:
                    sizes.append((len(gzip.compress(fh.read(), 9)), os.path.relpath(path, a.worktree)))
    total_kb = sum(s for s, _ in sizes) / 1024
    if not sizes:
        emit("not-needed", f"No JavaScript or CSS under {a.dir}.")
    if total_kb <= a.max_kb:
        emit("passed", f"{total_kb:.1f} KiB gzipped, within the {a.max_kb:g} KiB budget.", checked=len(sizes))
    largest = sorted(sizes, reverse=True)[:5]
    findings = [{
        "id": f"bundle-budget/{path}",
        "file": path,
        "startLine": None,
        "endLine": None,
        "severity": "medium",
        "classification": "unambiguous",
        "message": f"{size / 1024:.1f} KiB gzipped (one of the largest assets).",
        "ruleId": "bundle-budget/over",
    } for size, path in largest]
    emit("failed", f"{total_kb:.1f} KiB gzipped exceeds the {a.max_kb:g} KiB budget by {total_kb - a.max_kb:.1f} KiB.", findings, checked=len(sizes))


if __name__ == "__main__":
    main()
