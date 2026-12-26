"""This check's findings, and its one `ql-check-result/v1` answer that ends the run."""
import json
import os
import sys
import time
from typing import NoReturn

from locale_files import line_of

START = time.monotonic()
TOOL = {"name": "i18n-key-parity", "version": "1.0.0"}


def finding(worktree, rule, path, key, message):
    rel = os.path.relpath(path, worktree)
    line = line_of(path, key) if os.path.exists(path) else None
    return {
        "id": f"i18n-key-parity/{rule}/{rel}/{key}", "file": rel, "startLine": line, "endLine": line,
        "severity": "low" if rule == "orphan" else "medium", "classification": "unambiguous", "message": message,
        "ruleId": f"i18n-key-parity/{rule}"}


def check_result(status, summary, findings, checked, not_checked):
    out = {
        "format": "ql-check-result/v1",
        "status": status,
        "summary": summary[:300],
        "durationMs": int((time.monotonic() - START) * 1000),
        "tool": TOOL,
        "findings": list(findings)[:500],
    }
    if checked is not None:
        out["checked"] = checked
    if not_checked:
        out["notChecked"] = list(not_checked)[:200]
    return out


def emit(status, summary, findings=(), checked=None, not_checked=()) -> NoReturn:
    print(json.dumps(check_result(status, summary, findings, checked, not_checked)))
    sys.exit(0)
