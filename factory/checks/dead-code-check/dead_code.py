#!/usr/bin/env python3
"""Dead code: public symbols and modules a change ADDS that nothing references.

builtin engine (default): Python via ast, JavaScript/TypeScript via named `export` lines;
every tracked or untracked text file is a possible reference. Only symbols new since the base
revision are reported, so existing debt never fails a change. Decorated Python functions and
classes (routes, fixtures, tasks) are skipped. vulture engine: runs a local `vulture` and keeps
its findings on changed files. Python 3.9+ standard library only.
"""
import argparse
import os
import re
import shutil
import subprocess
import sys
from collections import Counter

# A component's folder is hashed: importing a neighbour must not leave a __pycache__ in it.
sys.dont_write_bytecode = True

from check_result import emit, finding
from public_symbols import JS, PY, expects_importer, is_test, stem_of, symbols
from repository import changed_files, git, read

REF_EXT = PY + JS + (".vue", ".svelte", ".html", ".toml", ".yaml", ".yml", ".json", ".cfg", ".ini", ".md", ".txt", ".sh")
TOKEN = re.compile(r"[A-Za-z_$][\w$]*")
MAX_FILES = 20000


def count_tokens(worktree, changed):
    """Every token in the repository, and (text, tokens) of each changed file."""
    code, tracked = git(worktree, "ls-files", "--cached", "--others", "--exclude-standard")
    if code != 0:
        emit("unavailable", "git could not list the repository files.")
    files = [f for f in tracked.splitlines() if f.endswith(REF_EXT)][:MAX_FILES]
    total, per_file = Counter(), {}
    for rel in files:
        text = read(os.path.join(worktree, rel))
        if text is None:
            continue
        counts = Counter(TOKEN.findall(text))
        total.update(counts)
        if rel in changed:
            per_file[rel] = (text, counts)
    return total, per_file


def base_symbols(worktree, since, rel):
    code, text = git(worktree, "show", f"{since}:{rel}")
    return (symbols(rel, text) or {}) if code == 0 else {}


def builtin(worktree, since, changed, added):
    total, per_file = count_tokens(worktree, changed)
    findings, not_checked, checked = [], [], 0
    for rel in sorted(changed):
        if rel not in per_file or is_test(rel):
            continue
        text, own = per_file[rel]
        head = symbols(rel, text)
        if head is None:
            not_checked.append({"path": rel, "reason": "syntax error"})
            continue
        checked += 1
        base = base_symbols(worktree, since, rel)
        for name, line in sorted(head.items(), key=lambda kv: kv[1]):
            if name not in base and total[name] <= own[name] <= 1:
                findings.append(finding("unused-symbol", rel, line, f"`{name}` is new and referenced nowhere in the repository.",
                                        "Use it, make it private, or delete it."))
        stem = stem_of(rel)
        if rel in added and expects_importer(rel, text) and total[stem] <= own[stem]:
            findings.append(finding("unreferenced-file", rel, None, f"{rel} is new and no other file imports or names it.",
                                    "Import it where it is needed, or delete it."))
    return findings, not_checked, checked


def vulture(worktree, changed, min_confidence):
    exe = shutil.which("vulture")
    if exe is None:
        emit("unavailable", "vulture is not installed: `pip install vulture`, or use the builtin engine.")
    res = subprocess.run([exe, ".", "--min-confidence", str(min_confidence), "--exclude", ".venv,venv,node_modules,dist,build"],
                         cwd=worktree, capture_output=True, text=True)
    if res.returncode not in (0, 1, 3):
        emit("unavailable", f"vulture exited {res.returncode}: {res.stderr.strip()[:200]}")
    findings = []
    for line in res.stdout.splitlines():
        m = re.match(r"^(.+?):(\d+): (.+?) \((\d+)% confidence", line)
        if m:
            rel = os.path.normpath(m.group(1))
            if rel in changed and not is_test(rel):
                findings.append(finding("vulture", rel, int(m.group(2)), f"{m.group(3)} ({m.group(4)}% confidence).",
                                        "Remove it, or whitelist it in a vulture whitelist file."))
    return findings, [], len([c for c in changed if c.endswith(PY)])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", required=True)
    ap.add_argument("--since", required=True)
    ap.add_argument("--engine", choices=("builtin", "vulture"), default="builtin")
    ap.add_argument("--min-confidence", type=int, default=80)
    a = ap.parse_args()
    worktree = os.path.realpath(a.worktree)
    changed, added = changed_files(worktree, a.since, PY if a.engine == "vulture" else PY + JS)
    if not changed:
        emit("not-needed", "No Python, JavaScript or TypeScript file changed.")
    if a.engine == "vulture":
        findings, not_checked, checked = vulture(worktree, changed, a.min_confidence)
    else:
        findings, not_checked, checked = builtin(worktree, a.since, changed, added)
    if checked == 0 and not_checked:
        emit("unavailable", "No changed source file could be parsed.", not_checked=not_checked)
    if findings:
        emit("failed", f"{len(findings)} new unused symbol(s) or file(s) in {checked} changed file(s).", findings, checked, not_checked)
    emit("passed", f"Every new public symbol in {checked} changed file(s) is referenced.", checked=checked, not_checked=not_checked)


if __name__ == "__main__":
    main()
