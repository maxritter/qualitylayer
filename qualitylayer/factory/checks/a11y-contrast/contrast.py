#!/usr/bin/env python3
"""Contrast: WCAG 2.x ratio of literal color/background pairs inside one CSS rule."""
import argparse
import os
import re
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

RULE = re.compile(r"([^{}]+)\{([^{}]*)\}")
HEX = r"#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b"
FG = re.compile(r"(?:^|;|\s)color\s*:\s*(" + HEX + ")")
BG = re.compile(r"background(?:-color)?\s*:\s*(" + HEX + ")")


def rgb(hexv):
    h = hexv.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]


def luminance(hexv):
    ch = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb(hexv)]
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]


def ratio(a, b):
    hi, lo = sorted((luminance(a), luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", required=True)
    ap.add_argument("--since", default="HEAD")
    ap.add_argument("--min-ratio", type=float, default=4.5)
    a = ap.parse_args()
    files = changed_files(a.worktree, a.since)
    if files is None:
        emit("unavailable", "Could not read the diff with git.")
    sheets = [f for f in files if f.endswith((".css", ".scss")) and os.path.isfile(os.path.join(a.worktree, f))]
    if not sheets:
        emit("not-needed", "No stylesheet changed.")
    findings, pairs = [], 0
    for rel in sheets:
        with open(os.path.join(a.worktree, rel), encoding="utf-8", errors="replace") as fh:
            text = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group(0).count("\n"), fh.read(), flags=re.S)
        for m in RULE.finditer(text):
            fg, bg = FG.search(m.group(2)), BG.search(m.group(2))
            if not (fg and bg):
                continue
            pairs += 1
            r = ratio(fg.group(1), bg.group(1))
            if r < a.min_ratio:
                line = text.count("\n", 0, m.start(2)) + 1
                selector = " ".join(m.group(1).split())[-80:]
                findings.append({
                    "id": f"a11y-contrast/{rel}:{line}",
                    "file": rel,
                    "startLine": line,
                    "endLine": line,
                    "severity": "medium",
                    "classification": "unambiguous",
                    "message": f"{selector}: {fg.group(1)} on {bg.group(1)} is {r:.2f}:1, below {a.min_ratio:g}:1.",
                    "ruleId": "a11y-contrast/ratio",
                })
    notes = [{"reason": "only literal hex color pairs inside one rule are measured; variables and inherited backgrounds are not"}]
    if findings:
        emit("failed", f"{len(findings)} of {pairs} color pair(s) fall below {a.min_ratio:g}:1.", findings, checked=pairs, not_checked=notes)
    emit("passed", f"{pairs} color pair(s) in {len(sheets)} stylesheet(s) meet {a.min_ratio:g}:1.", checked=pairs, not_checked=notes)


if __name__ == "__main__":
    main()
