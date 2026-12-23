#!/usr/bin/env python3
"""License compliance: dependency licenses from lockfiles, SBOMs and a local Python venv
checked against allowed and denied SPDX identifiers. Python 3.9+ standard library only.

Sources: package-lock.json (v2/v3), CycloneDX JSON (*.cdx.json, bom.json), SPDX JSON
(*.spdx.json), and *.dist-info/METADATA in .venv or venv. Only sources changed since the
base revision are read, unless --all is given.
"""
import argparse
import email.parser
import fnmatch
import glob
import json
import os
import re
import subprocess
import sys
import time
from typing import NoReturn

START = time.monotonic()
DEFAULT_DENY = "AGPL-*,GPL-*,SSPL-*,BUSL-*,Commons-Clause"
ALIASES = {
    "mit license": "MIT", "the mit license": "MIT", "mit": "MIT", "expat": "MIT",
    "apache 2.0": "Apache-2.0", "apache-2": "Apache-2.0", "apache license 2.0": "Apache-2.0",
    "apache software license": "Apache-2.0", "apache license, version 2.0": "Apache-2.0", "apache2": "Apache-2.0",
    "bsd": "BSD-3-Clause", "bsd license": "BSD-3-Clause", "new bsd license": "BSD-3-Clause",
    "bsd-3": "BSD-3-Clause", "3-clause bsd": "BSD-3-Clause", "simplified bsd": "BSD-2-Clause",
    "isc license": "ISC", "isc license (iscl)": "ISC", "python software foundation license": "PSF-2.0",
    "mozilla public license 2.0 (mpl 2.0)": "MPL-2.0", "mpl 2.0": "MPL-2.0",
    "gnu general public license v3 (gplv3)": "GPL-3.0-only", "gplv3": "GPL-3.0-only", "gpl-3.0": "GPL-3.0-only",
    "gnu general public license v2 (gplv2)": "GPL-2.0-only", "gplv2": "GPL-2.0-only",
    "gnu affero general public license v3": "AGPL-3.0-only", "agpl-3.0": "AGPL-3.0-only",
    "gnu lesser general public license v3 (lgplv3)": "LGPL-3.0-only", "lgplv3": "LGPL-3.0-only",
    "the unlicense (unlicense)": "Unlicense", "public domain": "Unlicense", "0bsd": "0BSD",
}
CLASSIFIER = re.compile(r"^License :: (?:OSI Approved :: )?(.+)$")


def emit(status, summary, findings=(), checked=None, not_checked=()) -> NoReturn:
    out = {
        "format": "ql-check-result/v1",
        "status": status,
        "summary": summary[:300],
        "durationMs": int((time.monotonic() - START) * 1000),
        "tool": {"name": "license-compliance", "version": "1.0.0"},
        "findings": list(findings)[:500],
    }
    if checked is not None:
        out["checked"] = checked
    if not_checked:
        out["notChecked"] = list(not_checked)[:200]
    print(json.dumps(out))
    sys.exit(0)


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


def normalize(raw):
    if raw is None:
        return None
    text = str(raw).strip()
    if not text or text.upper() in ("UNKNOWN", "NOASSERTION", "NONE", "SEE LICENSE IN LICENSE"):
        return None
    return ALIASES.get(text.lower(), text)


def alternatives(expr):
    """SPDX expression -> list of AND-groups; the package complies when one group fully complies."""
    cleaned = re.sub(r"[()]", " ", expr)
    return [[normalize(t) for t in re.split(r"\s+AND\s+", part.strip(), flags=re.I) if t.strip()]
            for part in re.split(r"\s+OR\s+|\s*/\s*", cleaned, flags=re.I) if part.strip()]


def verdict(expr, allow, deny):
    """Returns (rule, severity) or None when compliant."""
    groups = alternatives(expr)
    def ok(lic):
        if any(fnmatch.fnmatchcase(lic, pat) for pat in deny):
            return "denied"
        if allow and not any(fnmatch.fnmatchcase(lic, pat) for pat in allow):
            return "not-allowed"
        return None
    results = [[ok(lic) for lic in group if lic] for group in groups]
    if any(all(r is None for r in group) for group in results if group):
        return None
    flat = [r for group in results for r in group]
    return ("denied", "high") if "denied" in flat else ("not-allowed", "medium")


def from_package_lock(path):
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    for key, pkg in (data.get("packages") or {}).items():
        if not key or pkg.get("dev") and os.environ.get("QL_LICENSE_INCLUDE_DEV") != "1":
            continue
        name = key.split("node_modules/")[-1]
        lic = pkg.get("license")
        if isinstance(lic, dict):
            lic = lic.get("type")
        yield name, pkg.get("version", ""), lic


def from_cyclonedx(path):
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    for comp in data.get("components") or []:
        lic = None
        for entry in comp.get("licenses") or []:
            if "expression" in entry:
                lic = entry["expression"]
            elif isinstance(entry.get("license"), dict):
                lic = entry["license"].get("id") or entry["license"].get("name")
            if lic:
                break
        yield comp.get("name", "?"), comp.get("version", ""), lic


def from_spdx(path):
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    for pkg in data.get("packages") or []:
        lic = pkg.get("licenseConcluded") or pkg.get("licenseDeclared")
        yield pkg.get("name", "?"), pkg.get("versionInfo", ""), lic


def from_venv(meta_path):
    with open(meta_path, encoding="utf-8", errors="replace") as fh:
        msg = email.parser.Parser().parse(fh, headersonly=True)
    lic = msg.get("License-Expression")
    if not lic:
        classifiers = [m.group(1) for c in msg.get_all("Classifier") or [] if (m := CLASSIFIER.match(c))]
        lic = " OR ".join(classifiers) if classifiers else msg.get("License")
        if lic and len(lic) > 80:
            lic = None
    yield msg.get("Name", "?"), msg.get("Version", ""), lic


def sources(worktree, changed):
    found = []
    for pattern, reader in (("**/package-lock.json", from_package_lock), ("**/*.cdx.json", from_cyclonedx),
                            ("**/bom.json", from_cyclonedx), ("**/*.spdx.json", from_spdx)):
        for full in glob.glob(os.path.join(worktree, pattern), recursive=True):
            rel = os.path.relpath(full, worktree)
            if "node_modules" in rel.split(os.sep):
                continue
            if changed is None or rel in changed:
                found.append((rel, reader, [full]))
    lock_changed = changed is None or any(n in changed for n in ("pyproject.toml", "uv.lock", "poetry.lock", "requirements.txt", "Pipfile.lock"))
    for venv in (".venv", "venv"):
        metas = glob.glob(os.path.join(worktree, venv, "lib", "python*", "site-packages", "*.dist-info", "METADATA"))
        if metas and lock_changed:
            found.append((venv, from_venv, metas))
    return found


def read_packages(found):
    """((source, name, version, license) of each distinct package, unreadable sources)"""
    packages, not_checked = {}, []
    for rel, reader, paths in found:
        for path in paths:
            try:
                entries = list(reader(path))
            except (OSError, ValueError) as err:
                not_checked.append({"path": rel, "reason": f"unreadable: {str(err)[:150]}"})
                continue
            for name, version, lic in entries:
                packages.setdefault((name, version), (rel, name, version, lic))
    return list(packages.values()), not_checked


def finding(rule, severity, package, message, suggestion):
    rel, name, version, _ = package
    return {
        "id": f"license-compliance/{rule}/{name}@{version}", "file": rel if rel not in (".venv", "venv") else None,
        "startLine": None, "endLine": None, "severity": severity,
        "classification": "ambiguous" if rule == "unknown" else "unambiguous",
        "message": f"{name} {version} {message}", "suggestion": suggestion, "ruleId": f"license-compliance/{rule}"}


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
