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
import re
import subprocess
import sys
import time
from typing import NoReturn

START = time.monotonic()
METHODS = ("get", "put", "post", "delete", "options", "head", "patch", "trace")
CANDIDATES = (
    "openapi.json", "openapi.yaml", "openapi.yml", "swagger.json", "swagger.yaml",
    "docs/openapi.json", "docs/openapi.yaml", "api/openapi.json", "api/openapi.yaml",
)


def emit(status, summary, findings=(), checked=None, not_checked=()) -> NoReturn:
    out = {
        "format": "ql-check-result/v1",
        "status": status,
        "summary": summary[:300],
        "durationMs": int((time.monotonic() - START) * 1000),
        "tool": {"name": "openapi-breaking-diff", "version": "1.0.0"},
        "findings": list(findings)[:500],
    }
    if checked is not None:
        out["checked"] = checked
    if not_checked:
        out["notChecked"] = list(not_checked)[:200]
    print(json.dumps(out))
    sys.exit(0)


def git(worktree, *args):
    try:
        res = subprocess.run(["git", *args], cwd=worktree, capture_output=True, text=True)
    except OSError:
        return 127, ""
    return res.returncode, res.stdout


# --- YAML subset reader (block mappings, block sequences, flow [] / {}, quoted scalars) ---

def _scalar(text):
    t = text.strip()
    if t == "" or t in ("~", "null", "Null", "NULL"):
        return None
    if t[0] in "\"'":
        q = t[0]
        end = t.rfind(q)
        body = t[1:end] if end > 0 else t[1:]
        if q == "'":
            return body.replace("''", "'")
        try:
            return json.loads(f'"{body}"')
        except json.JSONDecodeError:
            return body
    if t in ("true", "True", "TRUE"):
        return True
    if t in ("false", "False", "FALSE"):
        return False
    if re.fullmatch(r"-?\d+", t):
        return int(t)
    if re.fullmatch(r"-?\d+\.\d*([eE][-+]?\d+)?", t):
        return float(t)
    if t.startswith("[") and t.endswith("]"):
        inner = t[1:-1].strip()
        return [] if not inner else [_scalar(p) for p in _split_flow(inner)]
    if t.startswith("{") and t.endswith("}"):
        inner = t[1:-1].strip()
        out = {}
        for part in _split_flow(inner) if inner else []:
            k, _, v = part.partition(":")
            out[str(_scalar(k))] = _scalar(v)
        return out
    return t


def _split_flow(text):
    parts, depth, cur, quote = [], 0, "", None
    for ch in text:
        if quote:
            cur += ch
            if ch == quote:
                quote = None
            continue
        if ch in "\"'":
            quote = ch
        elif ch in "[{":
            depth += 1
        elif ch in "]}":
            depth -= 1
        elif ch == "," and depth == 0:
            parts.append(cur)
            cur = ""
            continue
        cur += ch
    if cur.strip():
        parts.append(cur)
    return parts


def _strip_comment(line):
    quote = None
    for i, ch in enumerate(line):
        if quote:
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
        elif ch == "#" and (i == 0 or line[i - 1] in " \t"):
            return line[:i].rstrip()
    return line.rstrip()


def _split_key(text):
    """'key: value' -> (key, value) honouring quoted keys; None when not a mapping entry."""
    m = re.match(r"""^("(?:[^"\\]|\\.)*"|'[^']*'|[^'"#][^:#]*?)\s*:(?:\s+|$)(.*)$""", text)
    if not m:
        return None
    return str(_scalar(m.group(1))), m.group(2)


def parse_yaml(text):
    lines = []
    for raw in text.splitlines():
        if raw.strip() in ("---", "...") and not raw.startswith(" "):
            continue
        line = _strip_comment(raw.replace("\t", "  "))
        if line.strip():
            lines.append((len(line) - len(line.lstrip(" ")), line.strip()))
    pos = 0

    def block(indent):
        nonlocal pos
        if pos >= len(lines):
            return None
        if lines[pos][1].startswith("- ") or lines[pos][1] == "-":
            seq = []
            while pos < len(lines) and lines[pos][0] == indent and (lines[pos][1].startswith("- ") or lines[pos][1] == "-"):
                after_dash = lines[pos][1][1:]
                rest = after_dash.strip()
                item_indent = indent + 1 + len(after_dash) - len(after_dash.lstrip(" "))
                if rest == "":
                    pos += 1
                    seq.append(block(lines[pos][0]) if pos < len(lines) and lines[pos][0] > indent else None)
                elif _split_key(rest) and not rest.startswith(("[", "{", "\"", "'")):
                    lines[pos] = (item_indent, rest)
                    seq.append(block(item_indent))
                else:
                    seq.append(_scalar(rest))
                    pos += 1
            return seq
        mapping = {}
        while pos < len(lines) and lines[pos][0] == indent:
            entry = _split_key(lines[pos][1])
            if entry is None:
                raise ValueError(f"unsupported YAML line: {lines[pos][1][:60]}")
            key, value = entry
            pos += 1
            if value in ("|", "|-", ">", ">-", "|+", ">+"):
                chunk = []
                while pos < len(lines) and lines[pos][0] > indent:
                    chunk.append(lines[pos][1])
                    pos += 1
                mapping[key] = "\n".join(chunk)
            elif value == "":
                if pos < len(lines) and (lines[pos][0] > indent or (lines[pos][0] == indent and lines[pos][1].startswith("- "))):
                    mapping[key] = block(lines[pos][0])
                else:
                    mapping[key] = None
            else:
                mapping[key] = _scalar(value)
        return mapping

    result = block(lines[0][0]) if lines else None
    if pos != len(lines):
        raise ValueError(f"unsupported YAML near: {lines[pos][1][:60]}")
    return result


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


# --- comparison ---

def resolve(spec, node, depth=0):
    while isinstance(node, dict) and "$ref" in node and depth < 20:
        ref = node["$ref"]
        if not isinstance(ref, str) or not ref.startswith("#/"):
            return {}
        cur = spec
        for part in ref[2:].split("/"):
            cur = cur.get(part.replace("~1", "/").replace("~0", "~"), {}) if isinstance(cur, dict) else {}
        node, depth = cur, depth + 1
    return node if isinstance(node, dict) else {}


def fields(spec, schema, prefix="", depth=0, required_only=False):
    """Dotted property paths of a schema; arrays use []. Composition merges allOf/oneOf/anyOf."""
    schema = resolve(spec, schema)
    out = set()
    if depth > 8 or not schema:
        return out
    for key in ("allOf", "oneOf", "anyOf"):
        for sub in schema.get(key) or []:
            out |= fields(spec, sub, prefix, depth + 1, required_only)
    if schema.get("type") == "array" or "items" in schema:
        out |= fields(spec, schema.get("items") or {}, prefix + "[]", depth + 1, required_only)
    props = schema.get("properties") or {}
    required = set(schema.get("required") or [])
    for name, sub in props.items():
        if required_only and name not in required:
            continue
        path = f"{prefix}.{name}" if prefix else name
        out.add(path)
        out |= fields(spec, sub, path, depth + 1, required_only)
    if required_only:
        for name in required - set(props):
            out.add(f"{prefix}.{name}" if prefix else name)
    return out


def json_schema_of(spec, holder):
    content = resolve(spec, holder).get("content") or {}
    for media in ("application/json", "application/problem+json", "*/*"):
        if media in content:
            return content[media].get("schema") or {}
    for media, body in content.items():
        if "json" in media:
            return body.get("schema") or {}
    return resolve(spec, holder).get("schema") or {}


def params(spec, path_item, op):
    out = {}
    for p in (path_item.get("parameters") or []) + (op.get("parameters") or []):
        p = resolve(spec, p)
        if "name" in p and "in" in p:
            out[(p["in"], p["name"])] = bool(p.get("required")) or p["in"] == "path"
    return out


def line_of(text, needle):
    for i, line in enumerate(text.splitlines(), 1):
        if needle in line:
            return i
    return None


def compare(base, head, head_text, spec_path):
    findings = []

    def add(rule, severity, message, needle, suggestion):
        line = line_of(head_text, needle) if needle else None
        findings.append({
            "id": f"openapi-breaking-diff/{rule}/{len(findings) + 1}",
            "file": spec_path,
            "startLine": line,
            "endLine": line,
            "severity": severity,
            "classification": "unambiguous",
            "message": message,
            "suggestion": suggestion,
            "ruleId": f"openapi-breaking-diff/{rule}",
        })

    base_paths = base.get("paths") or {}
    head_paths = head.get("paths") or {}
    checked = 0
    for route, base_item in base_paths.items():
        base_item = resolve(base, base_item)
        if route not in head_paths:
            add("path-removed", "high", f"Path {route} was removed.", None, "Keep the route, return 410 with a sunset date, or version the API.")
            continue
        head_item = resolve(head, head_paths[route])
        for method in METHODS:
            if method not in base_item:
                continue
            checked += 1
            where = f"{method.upper()} {route}"
            if method not in head_item:
                add("method-removed", "high", f"{where} was removed.", route, "Keep the method or ship it under a new API version.")
                continue
            bop, hop = resolve(base, base_item[method]), resolve(head, head_item[method])
            for status, bresp in (bop.get("responses") or {}).items():
                if not str(status).startswith("2"):
                    continue
                hresp = (hop.get("responses") or {}).get(status)
                if hresp is None:
                    add("response-removed", "high", f"{where} no longer returns {status}.", route, "Keep the status code or add it back.")
                    continue
                gone = fields(base, json_schema_of(base, bresp)) - fields(head, json_schema_of(head, hresp))
                for field in sorted(gone):
                    add("response-field-removed", "high", f"{where} {status} response lost field `{field}`.", field.split(".")[-1].rstrip("[]") + ":", "Keep the field (deprecated) until every client stopped reading it.")
            bbody = json_schema_of(base, bop.get("requestBody") or {})
            hbody = json_schema_of(head, hop.get("requestBody") or {})
            if hop.get("requestBody") and resolve(head, hop["requestBody"]).get("required") and not (bop.get("requestBody") and resolve(base, bop["requestBody"]).get("required")):
                add("request-body-required", "high", f"{where} now requires a request body.", route, "Accept a missing body with the old default.")
            new_required = fields(head, hbody, required_only=True) - fields(base, bbody, required_only=True)
            for field in sorted(new_required):
                add("request-field-required", "high", f"{where} request body now requires `{field}`.", field.split(".")[-1] + ":", "Make the field optional with a server-side default.")
            bparams, hparams = params(base, base_item, bop), params(head, head_item, hop)
            for key, required in sorted(hparams.items()):
                if required and not bparams.get(key, False):
                    kind = "is now required" if key in bparams else "is new and required"
                    add("parameter-required", "high", f"{where} {key[0]} parameter `{key[1]}` {kind}.", key[1], "Make the parameter optional with a default.")
    return findings, checked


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
