#!/usr/bin/env python3
"""Migration dry run: apply -> rollback -> re-apply must all succeed."""
import argparse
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


def step(worktree, label, command):
    res = subprocess.run(shlex.split(command), cwd=worktree, capture_output=True, text=True)
    if res.returncode == 0:
        return None
    tail = "\n".join((res.stdout + res.stderr).strip().splitlines()[-12:])
    return {
        "id": f"migration-dry-run/{label}",
        "file": None,
        "startLine": None,
        "endLine": None,
        "severity": "high",
        "classification": "unambiguous",
        "message": f"{label} failed (exit {res.returncode}): {command}\n{tail}"[:2000],
        "ruleId": f"migration-dry-run/{label}",
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", required=True)
    ap.add_argument("--up", default="")
    ap.add_argument("--down", default="")
    a = ap.parse_args()
    if not a.up.strip():
        emit("unavailable", "No apply command: set the `up` parameter to a scratch-database migrate command.")
    plan = [("apply", a.up)]
    if a.down.strip():
        plan += [("rollback", a.down), ("re-apply", a.up)]
    for label, command in plan:
        finding = step(a.worktree, label, command)
        if finding:
            emit("failed", f"Migration {label} failed on the scratch database.", [finding], checked=len(plan))
    if not a.down.strip():
        emit("passed", "Migrations apply cleanly; no rollback command was given, so the rollback path is not proven.",
             checked=1, not_checked=[{"reason": "rollback not run: set the `down` parameter"}])
    emit("passed", "Apply, rollback and re-apply all succeeded on the scratch database.", checked=len(plan))


if __name__ == "__main__":
    main()
