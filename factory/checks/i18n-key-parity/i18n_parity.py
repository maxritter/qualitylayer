#!/usr/bin/env python3
"""i18n key parity: every locale JSON file has the base locale's keys, no orphans, and the
same placeholders. Python 3.9+ standard library only.

Layouts: <dir>/<locale>.json, or <dir>/<locale>/<namespace>.json. Nested objects flatten
to dotted keys. Placeholders: {name}, {{name}}, %s / %d / %(name)s, and ICU {count, plural, ...}.
"""
import argparse
import glob
import json
import os
import re
import subprocess
import sys
import time
from typing import NoReturn

START = time.monotonic()
LOCALE_DIRS = ("locales", "i18n", "lang", "translations", "messages")
LOCALE_NAME = re.compile(r"^[a-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$")
PLACEHOLDER = re.compile(
    r"\{\{\s*([\w.]+)\s*\}\}"
    r"|\{\s*(\w+)\s*,\s*(?:plural|select|selectordinal|number|date|time)\b"
    r"|\{\s*([\w.]+)\s*(?:,[^{}]*)?\}"
    r"|%\((\w+)\)[sd]|%[sd]"
)


def emit(status, summary, findings=(), checked=None, not_checked=()) -> NoReturn:
    out = {
        "format": "ql-check-result/v1",
        "status": status,
        "summary": summary[:300],
        "durationMs": int((time.monotonic() - START) * 1000),
        "tool": {"name": "i18n-key-parity", "version": "1.0.0"},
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
    for args in (["git", "diff", "--name-only", "--diff-filter=ACMRD", since], ["git", "ls-files", "--others", "--exclude-standard"]):
        try:
            res = subprocess.run(args, cwd=worktree, capture_output=True, text=True)
        except OSError:
            return None
        if res.returncode != 0:
            return None
        names.update(line for line in res.stdout.splitlines() if line)
    return names


def flatten(node, prefix=""):
    out = {}
    if isinstance(node, dict):
        for key, value in node.items():
            out.update(flatten(value, f"{prefix}.{key}" if prefix else str(key)))
    else:
        out[prefix] = node
    return out


def placeholders(value):
    if not isinstance(value, str):
        return set()
    found = set()
    for m in PLACEHOLDER.finditer(value):
        found.add(next((g for g in m.groups() if g), m.group(0)))
    return found


def find_dirs(worktree, explicit):
    if explicit:
        return [explicit]
    dirs = []
    for name in LOCALE_DIRS:
        for full in glob.glob(os.path.join(worktree, "**", name), recursive=True):
            rel = os.path.relpath(full, worktree)
            parts = rel.split(os.sep)
            if os.path.isdir(full) and "node_modules" not in parts and not any(p.startswith(".") for p in parts):
                dirs.append(rel)
    return sorted(set(dirs))


def load_locales(root):
    """{locale: {namespace: path}} for both supported layouts."""
    locales = {}
    for entry in sorted(os.listdir(root)):
        full = os.path.join(root, entry)
        if entry.endswith(".json") and LOCALE_NAME.match(entry[:-5]):
            locales.setdefault(entry[:-5], {})[""] = full
        elif os.path.isdir(full) and LOCALE_NAME.match(entry):
            locales.setdefault(entry, {})
            for ns in sorted(os.listdir(full)):
                if ns.endswith(".json"):
                    locales.setdefault(entry, {})[ns[:-5]] = os.path.join(full, ns)
    return locales


def line_of(path, key):
    leaf = key.split(".")[-1]
    try:
        with open(path, encoding="utf-8") as fh:
            for i, line in enumerate(fh, 1):
                if f'"{leaf}"' in line:
                    return i
    except OSError:
        pass
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", required=True)
    ap.add_argument("--since", default="")
    ap.add_argument("--dir", default="", help="Locale folder relative to the worktree; empty: find locales/, i18n/, lang/ ...")
    ap.add_argument("--base-locale", default="en")
    ap.add_argument("--orphans", choices=("report", "ignore"), default="report")
    a = ap.parse_args()
    worktree = os.path.realpath(a.worktree)
    dirs = find_dirs(worktree, a.dir.strip())
    dirs = [d for d in dirs if os.path.isdir(os.path.join(worktree, d)) and load_locales(os.path.join(worktree, d))]
    if not dirs:
        emit("not-needed", "No locale folder with JSON translations in this repository.")
    if a.since:
        changed = changed_files(worktree, a.since)
        if changed is None:
            emit("unavailable", f"git could not diff against {a.since}: fetch the base, then retry.")
        dirs = [d for d in dirs if any(c == d or c.startswith(d.rstrip("/") + "/") for c in changed)]
        if not dirs:
            emit("not-needed", "No translation file changed.")
    findings, not_checked = [], []
    checked = 0

    def add(rule, severity, path, key, message):
        rel = os.path.relpath(path, worktree)
        line = line_of(path, key) if os.path.exists(path) else None
        findings.append({
            "id": f"i18n-key-parity/{rule}/{rel}/{key}", "file": rel, "startLine": line, "endLine": line,
            "severity": severity, "classification": "unambiguous", "message": message, "ruleId": f"i18n-key-parity/{rule}"})

    for d in dirs:
        root = os.path.join(worktree, d)
        locales = load_locales(root)
        if a.base_locale not in locales:
            not_checked.append({"path": d, "reason": f"base locale {a.base_locale} missing"})
            continue
        parsed = {}
        for loc, namespaces in locales.items():
            for ns, path in namespaces.items():
                try:
                    with open(path, encoding="utf-8") as fh:
                        parsed[(loc, ns)] = (path, flatten(json.load(fh)))
                except (OSError, ValueError) as err:
                    not_checked.append({"path": os.path.relpath(path, worktree), "reason": f"invalid JSON: {str(err)[:120]}"})
        for ns, base_path in locales[a.base_locale].items():
            if (a.base_locale, ns) not in parsed:
                continue
            _, base_keys = parsed[(a.base_locale, ns)]
            for loc in sorted(locales):
                if loc == a.base_locale:
                    continue
                label = f"{loc}/{ns}" if ns else loc
                if ns not in locales[loc]:
                    expected = os.path.join(root, loc, f"{ns}.json") if ns else os.path.join(root, f"{loc}.json")
                    add("missing-file", "medium", expected, "", f"{label}: namespace file is missing ({len(base_keys)} keys).")
                    continue
                if (loc, ns) not in parsed:
                    continue
                path, keys = parsed[(loc, ns)]
                checked += 1
                for key in sorted(set(base_keys) - set(keys)):
                    add("missing", "medium", path, key, f"{label}: missing key `{key}`.")
                if a.orphans == "report":
                    for key in sorted(set(keys) - set(base_keys)):
                        add("orphan", "low", path, key, f"{label}: key `{key}` is not in {a.base_locale}.")
                for key in sorted(set(keys) & set(base_keys)):
                    want, got = placeholders(base_keys[key]), placeholders(keys[key])
                    if want != got:
                        add("placeholder", "medium", path, key,
                            f"{label}: `{key}` placeholders {sorted(got) or 'none'} differ from {a.base_locale} {sorted(want) or 'none'}.")
    if checked == 0 and not findings:
        emit("unavailable", "No locale file could be compared.", not_checked=not_checked)
    blocking = [f for f in findings if f["severity"] != "low"]
    if blocking:
        emit("failed", f"{len(blocking)} translation gap(s) across {checked} locale file(s).", findings, checked, not_checked)
    emit("passed", f"{checked} locale file(s) match {a.base_locale}" + (f"; {len(findings)} orphan key(s)." if findings else "."),
         findings, checked, not_checked)


if __name__ == "__main__":
    main()
