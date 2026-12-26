"""This check's findings, and its one `ql-check-result/v1` answer that ends the run."""
import json
import sys
import time
from typing import NoReturn

START = time.monotonic()
TOOL = {"name": "compare-with-base", "version": "1.0.0"}


class CannotCompare(Exception):
    """Old and new could not be compared, so nothing is said about the change."""


def finding(rule, name, message, suggestion=None):
    out = {
        "id": f"compare-with-base/{rule}/{name}"[:200], "file": None, "startLine": None, "endLine": None,
        "severity": "high", "classification": "unambiguous", "message": message[:2000],
        "ruleId": f"compare-with-base/{rule}"}
    if suggestion:
        out["suggestion"] = suggestion
    return out


def emit(status, summary, findings=(), checked=None, not_checked=()) -> NoReturn:
    out = {
        "format": "ql-check-result/v1",
        "status": status,
        "summary": summary if len(summary) <= 300 else summary[:299] + "…",
        "durationMs": int((time.monotonic() - START) * 1000),
        "tool": TOOL,
        "findings": list(findings)[:500],
    }
    if checked is not None:
        out["checked"] = checked
    if not_checked:
        out["notChecked"] = [{"reason": reason[:200]} for reason in not_checked][:200]
    print(json.dumps(out))
    sys.exit(0)
