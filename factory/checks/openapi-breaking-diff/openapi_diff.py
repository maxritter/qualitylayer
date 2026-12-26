#!/usr/bin/env python3
"""OpenAPI breaking diff: compares the spec at the base revision with the working tree.

Breaks: a removed path or method, a removed success-response field, a new required
request-body field, a new required parameter, an optional parameter made required.
Python 3.9+ standard library only. YAML specs use PyYAML when installed, otherwise a
built-in reader for the block-style YAML that OpenAPI files use.
"""
import argparse
import json
import os
import subprocess
import sys

# A component's folder is hashed: importing a neighbour must not leave a __pycache__ in it.
sys.dont_write_bytecode = True

from breaking_changes import compare
from check_result import emit
from yaml_subset import parse_yaml

CANDIDATES = (
    "openapi.json", "openapi.yaml", "openapi.yml", "swagger.json", "swagger.yaml",
    "docs/openapi.json", "docs/openapi.yaml", "api/openapi.json", "api/openapi.yaml",
)


def git(worktree, *args):
    try:
        res = subprocess.run(["git", *args], cwd=worktree, capture_output=True, text=True)
    except OSError:
        return 127, ""
    return res.returncode, res.stdout


def load_spec(text, path):
    if path.endswith(".json"):
        return json.loads(text)
    if os.environ.get("QL_OPENAPI_NO_PYYAML") != "1":
        try:
            import yaml  # type: ignore
            return yaml.safe_load(text)
        except ImportError:
            pass
    return parse_yaml(text)


def find_spec(worktree, explicit):
    if explicit:
        return explicit
    for name in CANDIDATES:
        if os.path.isfile(os.path.join(worktree, name)):
            return name
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", required=True)
    ap.add_argument("--since", required=True, help="Base revision (QualityLayer passes {since}).")
    ap.add_argument("--spec", default="", help="Spec path relative to the worktree; empty: detect.")
    a = ap.parse_args()
    worktree = os.path.realpath(a.worktree)
    code, _ = git(worktree, "rev-parse", "--verify", "--quiet", f"{a.since}^{{commit}}")
    if code != 0:
        emit("unavailable", f"Base revision {a.since} is not in this repository: fetch it, then retry.")
    spec_path = find_spec(worktree, a.spec.strip())
    if spec_path is None:
        emit("not-needed", "No OpenAPI spec in this repository.")
    full = os.path.realpath(os.path.join(worktree, spec_path))
    if not full.startswith(worktree + os.sep):
        emit("unavailable", f"Spec path {spec_path} leaves the repository.")
    code, base_text = git(worktree, "show", f"{a.since}:{spec_path}")
    if not os.path.isfile(full):
        if code == 0:
            emit("failed", f"{spec_path} was deleted: every route it described is gone.", [{
                "id": "openapi-breaking-diff/spec-removed", "file": spec_path, "startLine": None, "endLine": None,
                "severity": "high", "classification": "unambiguous", "message": "The OpenAPI spec was removed.",
                "ruleId": "openapi-breaking-diff/spec-removed"}])
        emit("not-needed", f"No OpenAPI spec at {spec_path}.")
    if code != 0:
        emit("not-needed", f"{spec_path} is new since {a.since}: nothing existing can break.")
    with open(full, encoding="utf-8") as fh:
        head_text = fh.read()
    if head_text == base_text:
        emit("not-needed", f"{spec_path} is unchanged since {a.since}.")
    try:
        base, head = load_spec(base_text, spec_path), load_spec(head_text, spec_path)
    except (ValueError, json.JSONDecodeError, UnicodeDecodeError) as err:
        emit("unavailable", f"Could not read {spec_path}: {err}", not_checked=[{"path": spec_path, "reason": "parse error"}])
    if not isinstance(base, dict) or not isinstance(head, dict):
        emit("unavailable", f"{spec_path} is not an OpenAPI document.", not_checked=[{"path": spec_path, "reason": "not a mapping"}])
    findings, checked = compare(base, head, head_text, spec_path)
    if findings:
        emit("failed", f"{len(findings)} breaking change(s) in {spec_path} across {checked} operation(s).", findings, checked)
    emit("passed", f"No breaking change in {spec_path}: {checked} existing operation(s) still compatible.", checked=checked)


if __name__ == "__main__":
    main()
