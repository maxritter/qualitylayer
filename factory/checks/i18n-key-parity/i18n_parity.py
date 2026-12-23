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


def finding(worktree, rule, path, key, message):
    rel = os.path.relpath(path, worktree)
    line = line_of(path, key) if os.path.exists(path) else None
    return {
        "id": f"i18n-key-parity/{rule}/{rel}/{key}", "file": rel, "startLine": line, "endLine": line,
        "severity": "low" if rule == "orphan" else "medium", "classification": "unambiguous", "message": message,
        "ruleId": f"i18n-key-parity/{rule}"}


def parse_locales(worktree, locales):
    """({(locale, namespace): flat keys}, unreadable files)"""
    parsed, not_checked = {}, []
    for loc, namespaces in locales.items():
        for ns, path in namespaces.items():
            try:
                with open(path, encoding="utf-8") as fh:
                    parsed[(loc, ns)] = flatten(json.load(fh))
            except (OSError, ValueError) as err:
                not_checked.append({"path": os.path.relpath(path, worktree), "reason": f"invalid JSON: {str(err)[:120]}"})
    return parsed, not_checked


def key_gaps(label, base_locale, base_keys, keys):
    """(rule, key, message) for every key that differs from the base locale."""
    for key in sorted(set(base_keys) - set(keys)):
        yield "missing", key, f"{label}: missing key `{key}`."
    for key in sorted(set(keys) - set(base_keys)):
        yield "orphan", key, f"{label}: key `{key}` is not in {base_locale}."
    for key in sorted(set(keys) & set(base_keys)):
        want, got = placeholders(base_keys[key]), placeholders(keys[key])
        if want != got:
            yield "placeholder", key, (f"{label}: `{key}` placeholders {sorted(got) or 'none'} "
                                       f"differ from {base_locale} {sorted(want) or 'none'}.")


def compare_folder(worktree, folder, base_locale):
    """(findings, unreadable files, number of compared files) of one locale folder."""
    root = os.path.join(worktree, folder)
    locales = load_locales(root)
    if base_locale not in locales:
        return [], [{"path": folder, "reason": f"base locale {base_locale} missing"}], 0
    parsed, not_checked = parse_locales(worktree, locales)
    findings, checked = [], 0
    others = sorted(set(locales) - {base_locale})
    pairs = [(ns, loc) for ns in locales[base_locale] if (base_locale, ns) in parsed for loc in others]
    for ns, loc in pairs:
        base_keys = parsed[(base_locale, ns)]
        label = f"{loc}/{ns}" if ns else loc
        if ns not in locales[loc]:
            expected = os.path.join(root, loc, f"{ns}.json") if ns else os.path.join(root, f"{loc}.json")
            findings.append(finding(worktree, "missing-file", expected, "",
                                    f"{label}: namespace file is missing ({len(base_keys)} keys)."))
        elif (loc, ns) in parsed:
            checked += 1
            for rule, key, message in key_gaps(label, base_locale, base_keys, parsed[(loc, ns)]):
                findings.append(finding(worktree, rule, locales[loc][ns], key, message))
    return findings, not_checked, checked


def translation_folders(worktree, explicit, since):
    dirs = find_dirs(worktree, explicit)
    dirs = [d for d in dirs if os.path.isdir(os.path.join(worktree, d)) and load_locales(os.path.join(worktree, d))]
    if not dirs:
        emit("not-needed", "No locale folder with JSON translations in this repository.")
    if not since:
        return dirs
    changed = changed_files(worktree, since)
    if changed is None:
        emit("unavailable", f"git could not diff against {since}: fetch the base, then retry.")
    dirs = [d for d in dirs if any(c == d or c.startswith(d.rstrip("/") + "/") for c in changed)]
    if not dirs:
        emit("not-needed", "No translation file changed.")
    return dirs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", required=True)
    ap.add_argument("--since", default="")
    ap.add_argument("--dir", default="", help="Locale folder relative to the worktree; empty: find locales/, i18n/, lang/ ...")
    ap.add_argument("--base-locale", default="en")
    ap.add_argument("--orphans", choices=("report", "ignore"), default="report")
    a = ap.parse_args()
    worktree = os.path.realpath(a.worktree)
    findings, not_checked, checked = [], [], 0
    for folder in translation_folders(worktree, a.dir.strip(), a.since):
        found, unread, compared = compare_folder(worktree, folder, a.base_locale)
        findings += [f for f in found if a.orphans == "report" or f["ruleId"] != "i18n-key-parity/orphan"]
        not_checked += unread
        checked += compared
    if checked == 0 and not findings:
        emit("unavailable", "No locale file could be compared.", not_checked=not_checked)
    blocking = [f for f in findings if f["severity"] != "low"]
    if blocking:
        emit("failed", f"{len(blocking)} translation gap(s) across {checked} locale file(s).", findings, checked, not_checked)
    emit("passed", f"{checked} locale file(s) match {a.base_locale}" + (f"; {len(findings)} orphan key(s)." if findings else "."),
         findings, checked, not_checked)


if __name__ == "__main__":
    main()
