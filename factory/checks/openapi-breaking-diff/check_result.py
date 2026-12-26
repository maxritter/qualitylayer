"""This check's findings, and its one `ql-check-result/v1` answer that ends the run."""
import json
import sys
import time
from typing import NoReturn

START = time.monotonic()
TOOL = {"name": "openapi-breaking-diff", "version": "1.0.0"}


def line_of(text, needle):
    for i, line in enumerate(text.splitlines(), 1):
        if needle in line:
            return i
    return None


def finding(number, spec_path, head_text, *found):
    rule, message, needle, suggestion = found
    line = line_of(head_text, needle) if needle else None
    return {
        "id": f"openapi-breaking-diff/{rule}/{number}",
        "file": spec_path,
        "startLine": line,
        "endLine": line,
        "severity": "high",
        "classification": "unambiguous",
        "message": message,
        "suggestion": suggestion,
        "ruleId": f"openapi-breaking-diff/{rule}",
    }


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
