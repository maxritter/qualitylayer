"""This check's findings, and its one `ql-check-result/v1` answer that ends the run."""
import json
import sys
import time
from typing import NoReturn

START = time.monotonic()
TOOL = {"name": "license-compliance", "version": "1.0.0"}


def finding(rule, severity, package, message, suggestion):
    rel, name, version, _ = package
    return {
        "id": f"license-compliance/{rule}/{name}@{version}", "file": rel if rel not in (".venv", "venv") else None,
        "startLine": None, "endLine": None, "severity": severity,
        "classification": "ambiguous" if rule == "unknown" else "unambiguous",
        "message": f"{name} {version} {message}", "suggestion": suggestion, "ruleId": f"license-compliance/{rule}"}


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
