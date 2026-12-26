#!/usr/bin/env python3
"""i18n key parity: every locale JSON file has the base locale's keys, no orphans, and the
same placeholders. Python 3.9+ standard library only.

Layouts: <dir>/<locale>.json, or <dir>/<locale>/<namespace>.json. Nested objects flatten
to dotted keys. Placeholders: {name}, {{name}}, %s / %d / %(name)s, and ICU {count, plural, ...}.
"""
import argparse
import os
import re
import subprocess
import sys

# A component's folder is hashed: importing a neighbour must not leave a __pycache__ in it.
sys.dont_write_bytecode = True

from check_result import emit, finding
from locale_files import find_dirs, load_locales, parse_locales

PLACEHOLDER = re.compile(
    r"\{\{\s*([\w.]+)\s*\}\}"
    r"|\{\s*(\w+)\s*,\s*(?:plural|select|selectordinal|number|date|time)\b"
    r"|\{\s*([\w.]+)\s*(?:,[^{}]*)?\}"
    r"|%\((\w+)\)[sd]|%[sd]"
)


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


def placeholders(value):
    if not isinstance(value, str):
        return set()
    found = set()
    for m in PLACEHOLDER.finditer(value):
        found.add(next((g for g in m.groups() if g), m.group(0)))
    return found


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
