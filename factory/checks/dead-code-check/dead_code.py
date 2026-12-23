#!/usr/bin/env python3
"""Dead code: public symbols and modules a change ADDS that nothing references.

builtin engine (default): Python via ast, JavaScript/TypeScript via named `export` lines;
every tracked or untracked text file is a possible reference. Only symbols new since the base
revision are reported, so existing debt never fails a change. Decorated Python functions and
classes (routes, fixtures, tasks) are skipped. vulture engine: runs a local `vulture` and keeps
its findings on changed files. Python 3.9+ standard library only.
"""
import argparse
import ast
import json
import os
import re
import shutil
import subprocess
import sys
import time
from collections import Counter
from typing import NoReturn

START = time.monotonic()
PY = (".py",)
JS = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")
REF_EXT = PY + JS + (".vue", ".svelte", ".html", ".toml", ".yaml", ".yml", ".json", ".cfg", ".ini", ".md", ".txt", ".sh")
TOKEN = re.compile(r"[A-Za-z_$][\w$]*")
JS_EXPORT = re.compile(r"^\s*export\s+(?:declare\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum|abstract\s+class)\s+([A-Za-z_$][\w$]*)")
SKIP_PARTS = {"migrations", "alembic", "versions", "scripts", "bin", "node_modules", "dist", "build", ".venv", "venv"}
JS_ROUTE_PARTS = {"pages", "app", "routes"}  # file-system routers load these by path
ENTRY_STEMS = {"__init__", "__main__", "main", "manage", "conftest", "setup", "index", "wsgi", "asgi", "settings", "cli"}
TEST_DIRS = {"tests", "test", "__tests__"}
TEST_ENDINGS = ("_test.py", ".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx", ".test.js", ".spec.js")
MAX_FILES = 20000
MAX_BYTES = 1024 * 1024


def emit(status, summary, findings=(), checked=None, not_checked=()) -> NoReturn:
    out = {
        "format": "ql-check-result/v1",
        "status": status,
        "summary": summary[:300],
        "durationMs": int((time.monotonic() - START) * 1000),
        "tool": {"name": "dead-code-check", "version": "1.0.0"},
        "findings": list(findings)[:500],
    }
    if checked is not None:
        out["checked"] = checked
    if not_checked:
        out["notChecked"] = list(not_checked)[:200]
    print(json.dumps(out))
    sys.exit(0)


def git(worktree, *args):
    try:
        res = subprocess.run(["git", *args], cwd=worktree, capture_output=True, text=True)
    except OSError:
        return 127, ""
    return res.returncode, res.stdout


def is_test(rel):
    name = os.path.basename(rel)
    in_test_dir = not TEST_DIRS.isdisjoint(rel.split("/"))
    return in_test_dir or name.startswith("test_") or name.endswith(TEST_ENDINGS)


def read(path):
    try:
        if os.path.getsize(path) > MAX_BYTES:
            return None
        with open(path, encoding="utf-8") as fh:
            return fh.read()
    except (OSError, UnicodeDecodeError):
        return None


def py_symbols(text):
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return None
    out = {}
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            if not node.name.startswith("_") and not node.decorator_list:
                out[node.name] = node.lineno
    return out


def js_symbols(text):
    out = {}
    for i, line in enumerate(text.splitlines(), 1):
        m = JS_EXPORT.match(line)
        if m:
            out.setdefault(m.group(1), i)
    return out


def symbols(rel, text):
    return py_symbols(text) if rel.endswith(PY) else js_symbols(text)


def finding(rule, rel, line, message, suggestion):
    return {
        "id": f"dead-code-check/{rule}/{rel}:{line or 0}", "file": rel, "startLine": line, "endLine": line,
        "severity": "low", "classification": "ambiguous", "message": message, "suggestion": suggestion,
        "ruleId": f"dead-code-check/{rule}"}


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


def stem_of(rel):
    return os.path.splitext(os.path.basename(rel))[0]


def expects_importer(rel, text):
    """False for files that a runner, router or person starts by path."""
    stem = stem_of(rel)
    if stem in ENTRY_STEMS or stem.endswith((".config", ".d")):
        return False
    parts = set(rel.split("/")[:-1])
    if parts & SKIP_PARTS or (rel.endswith(JS) and parts & JS_ROUTE_PARTS):
        return False
    return not text.startswith("#!") and "__main__" not in text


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


def changed_files(worktree, since, exts):
    """(changed, added) files of these types; untracked files count as added."""
    code, diff = git(worktree, "diff", "--name-status", "--diff-filter=ACMR", since)
    code2, untracked = git(worktree, "ls-files", "--others", "--exclude-standard")
    if code != 0 or code2 != 0:
        emit("unavailable", f"git could not diff against {since}: fetch the base, then retry.")
    added = {path for path in untracked.splitlines() if path.endswith(exts)}
    changed = set(added)
    for row in diff.splitlines():
        status, _, paths = row.partition("\t")
        path = paths.split("\t")[-1]
        if path.endswith(exts):
            changed.add(path)
            if status.startswith("A"):
                added.add(path)
    return changed, added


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
