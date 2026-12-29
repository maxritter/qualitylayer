#!/usr/bin/env python3
"""Docs links: relative file links and #anchors in changed Markdown must resolve."""
import argparse
import json
import os
import re
import subprocess
import sys
import time
from functools import lru_cache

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

LINK = re.compile(r"(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)|<a\s[^>]*href=\"([^\"]+)\"")
HEADING = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
FENCE = re.compile(r"^\s*(```|~~~)")
INLINE_CODE = re.compile(r"(`+)(?!`).+?(?<!`)\1(?!`)")
EXTERNAL = re.compile(r"^(?:[a-z][a-z0-9+.-]*:|//)", re.I)
MARKDOWN = (".md", ".mdx")
# QualityLayer's own files of a task quote commands and text; they are no docs.
TASK_FILES = "docs/plans/"


def slug(text):
    text = re.sub(r"<[^>]+>|[`*_~]", "", text).strip().lower()
    text = re.sub(r"[^\w\- ]", "", text)
    return text.replace(" ", "-")


@lru_cache(maxsize=None)
def anchors(path):
    found, seen, fenced = set(), {}, False
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            if FENCE.match(line):
                fenced = not fenced
                continue
            m = None if fenced else HEADING.match(line)
            if m:
                base = slug(m.group(2))
                n = seen.get(base, 0)
                seen[base] = n + 1
                found.add(base if n == 0 else f"{base}-{n}")
            for explicit in re.findall(r"\{#([\w-]+)\}|id=\"([\w-]+)\"", line):
                found.update(x for x in explicit if x)
    return found


def relative_links(path):
    """(line number, target) of every relative link outside code."""
    with open(path, encoding="utf-8", errors="replace") as fh:
        lines = fh.read().splitlines()
    fenced = False
    for no, line in enumerate(lines, 1):
        if FENCE.match(line):
            fenced = not fenced
        elif not fenced:
            targets = (m.group(1) or m.group(2) for m in LINK.finditer(INLINE_CODE.sub("", line)))
            yield from ((no, target) for target in targets if not EXTERNAL.match(target))


def destination(worktree, path, file_part):
    if not file_part:
        return path
    if file_part.startswith("/"):
        return os.path.normpath(os.path.join(worktree, file_part.lstrip("/")))
    return os.path.normpath(os.path.join(os.path.dirname(path), file_part))


def problem_with(worktree, path, target):
    """Why the link does not resolve, or None."""
    file_part, _, frag = target.partition("#")
    dest = destination(worktree, path, file_part)
    if not os.path.exists(dest):
        return f"links to {file_part}, which does not exist"
    if frag and dest.endswith(MARKDOWN) and frag.lower() not in anchors(dest):
        return f"links to #{frag}, which no heading in {os.path.relpath(dest, worktree)} defines"
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", required=True)
    ap.add_argument("--since", default="HEAD")
    a = ap.parse_args()
    files = changed_files(a.worktree, a.since)
    if files is None:
        emit("unavailable", "Could not read the diff with git.")
    docs = [
        f for f in files
        if f.endswith(MARKDOWN) and not f.startswith(TASK_FILES) and os.path.isfile(os.path.join(a.worktree, f))
    ]
    if not docs:
        emit("not-needed", "No Markdown changed.")
    findings = []
    for rel in docs:
        path = os.path.join(a.worktree, rel)
        for no, target in relative_links(path):
            problem = problem_with(a.worktree, path, target)
            if problem:
                findings.append({
                    "id": f"docs-links/{rel}:{no}:{target}"[:200],
                    "file": rel,
                    "startLine": no,
                    "endLine": no,
                    "severity": "medium",
                    "classification": "unambiguous",
                    "message": f"Broken link: {problem}.",
                    "ruleId": "docs-links/broken",
                })
    if findings:
        emit("failed", f"{len(findings)} broken link(s) in {len(docs)} changed Markdown file(s).", findings, checked=len(docs))
    emit("passed", f"Every relative link in {len(docs)} changed Markdown file(s) resolves.", checked=len(docs))


if __name__ == "__main__":
    main()
