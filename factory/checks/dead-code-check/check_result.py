"""This check's findings, and its one `ql-check-result/v1` answer that ends the run."""
import json
import sys
import time
from typing import NoReturn

START = time.monotonic()
TOOL = {"name": "dead-code-check", "version": "1.0.0"}


def finding(rule, rel, line, message, suggestion):
    return {
        "id": f"dead-code-check/{rule}/{rel}:{line or 0}", "file": rel, "startLine": line, "endLine": line,
        "severity": "low", "classification": "ambiguous", "message": message, "suggestion": suggestion,
        "ruleId": f"dead-code-check/{rule}"}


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
