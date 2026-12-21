#!/usr/bin/env python3
"""Flake soak: run one command N times in a row; any red run fails the check."""
import argparse
import os
import shlex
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


def detect(worktree):
    pkg = os.path.join(worktree, "package.json")
    if os.path.exists(pkg):
        with open(pkg, encoding="utf-8") as fh:
            scripts = json.load(fh).get("scripts", {})
        if "test" in scripts:
            runner = "bun" if os.path.exists(os.path.join(worktree, "bun.lock")) or os.path.exists(os.path.join(worktree, "bun.lockb")) else "npm"
            return f"{runner} run test"
    if any(os.path.exists(os.path.join(worktree, f)) for f in ("pytest.ini", "pyproject.toml", "setup.cfg")):
        return "python3 -m pytest -q"
    if os.path.exists(os.path.join(worktree, "go.mod")):
        return "go test ./..."
    if os.path.exists(os.path.join(worktree, "Cargo.toml")):
        return "cargo test"
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", required=True)
    ap.add_argument("--runs", type=float, default=5)
    ap.add_argument("--command", default="")
    a = ap.parse_args()
    runs = max(2, min(20, int(a.runs)))
    command = a.command.strip() or detect(a.worktree)
    if not command:
        emit("unavailable", "No soak command: set the `command` parameter or add a project test command.")
    findings = []
    for n in range(1, runs + 1):
        res = subprocess.run(shlex.split(command), cwd=a.worktree, capture_output=True, text=True)
        if res.returncode != 0:
            tail = (res.stdout + res.stderr).strip().splitlines()[-12:]
            findings.append({
                "id": f"flake-soak/run-{n}",
                "file": None,
                "startLine": None,
                "endLine": None,
                "severity": "high",
                "classification": "unambiguous",
                "message": f"Run {n} of {runs} failed (exit {res.returncode}): {command}\n" + "\n".join(tail)[:1800],
                "ruleId": "flake-soak/red-run",
            })
    if findings:
        emit("failed", f"{len(findings)} of {runs} runs failed: the flake is not fixed.", findings, checked=runs)
    emit("passed", f"{runs} of {runs} consecutive runs passed: {command}", checked=runs)


if __name__ == "__main__":
    main()
