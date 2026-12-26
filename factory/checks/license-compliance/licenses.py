#!/usr/bin/env python3
"""License compliance: dependency licenses from lockfiles, SBOMs and a local Python venv
checked against allowed and denied SPDX identifiers. Python 3.9+ standard library only.

Sources: package-lock.json (v2/v3), CycloneDX JSON (*.cdx.json, bom.json), SPDX JSON
(*.spdx.json), and *.dist-info/METADATA in .venv or venv. Only sources changed since the
base revision are read, unless --all is given.
"""
import argparse
import os
import subprocess
import sys

# A component's folder is hashed: importing a neighbour must not leave a __pycache__ in it.
sys.dont_write_bytecode = True

from check_result import emit, finding
from license_policy import normalize, verdict
from package_sources import read_packages, sources

DEFAULT_DENY = "AGPL-*,GPL-*,SSPL-*,BUSL-*,Commons-Clause"


def changed_files(worktree, since):
    names = set()
    for args in (["git", "diff", "--name-only", "--diff-filter=ACMR", since], ["git", "ls-files", "--others", "--exclude-standard"]):
        try:
            res = subprocess.run(args, cwd=worktree, capture_output=True, text=True)
        except OSError:
            return None
        if res.returncode != 0:
            return None
        names.update(line for line in res.stdout.splitlines() if line)
    return names


def judge(package, allow, deny):
    """The finding for one package, or None when its license complies."""
    expr = normalize(package[3])
    if expr is None:
        return finding("unknown", "low", package, "declares no license.",
                       "Check the package's repository and record its license, or replace it.")
    result = verdict(expr, allow, deny)
    if result is None:
        return None
    rule, severity = result
    policy = "denies" if rule == "denied" else "has not allowed"
    return finding(rule, severity, package, f"is licensed {expr}, which this project {policy}.",
                   "Replace the dependency, or record an approved exception in the policy.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", required=True)
    ap.add_argument("--since", default="")
    ap.add_argument("--allow", default="", help="Comma-separated SPDX ids or globs; empty allows all not denied.")
    ap.add_argument("--deny", default=DEFAULT_DENY)
    ap.add_argument("--unknown", choices=("ignore", "report"), default="report")
    ap.add_argument("--all", action="store_true", help="Read every source, not only those changed since --since.")
    a = ap.parse_args()
    worktree = os.path.realpath(a.worktree)
    split = lambda s: [p.strip() for p in s.split(",") if p.strip()]
    allow, deny = split(a.allow), split(a.deny)
    changed = None
    if not a.all:
        if not a.since:
            emit("unavailable", "No base revision given: pass --since or --all.")
        changed = changed_files(worktree, a.since)
        if changed is None:
            emit("unavailable", f"git could not diff against {a.since}: fetch the base, then retry.")
    found = sources(worktree, changed)
    if not found:
        emit("not-needed", "No dependency lockfile, SBOM or Python environment changed.")
    packages, not_checked = read_packages(found)
    checked = len(packages)
    if not checked and not_checked:
        emit("unavailable", "No dependency source could be read.", not_checked=not_checked)
    findings = [f for f in (judge(package, allow, deny) for package in packages) if f]
    if a.unknown == "ignore":
        findings = [f for f in findings if f["ruleId"] != "license-compliance/unknown"]
    blocking = [f for f in findings if f["severity"] in ("high", "medium")]
    if blocking:
        emit("failed", f"{len(blocking)} of {checked} package(s) violate the license policy.", findings, checked, not_checked)
    emit("passed", f"{checked} package(s) comply with the license policy" + (f"; {len(findings)} without a declared license." if findings else "."),
         findings, checked, not_checked)


if __name__ == "__main__":
    main()
