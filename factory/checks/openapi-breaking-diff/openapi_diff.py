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
from typing import NamedTuple, NoReturn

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

CONSTANTS = {
    "": None, "~": None, "null": None, "Null": None, "NULL": None,
    "true": True, "True": True, "TRUE": True, "false": False, "False": False, "FALSE": False,
}


def _quoted(text):
    quote = text[0]
    end = text.rfind(quote)
    body = text[1:end] if end > 0 else text[1:]
    if quote == "'":
        return body.replace("''", "'")
    try:
        return json.loads(f'"{body}"')
    except json.JSONDecodeError:
        return body


def _flow_mapping(inner):
    out = {}
    for part in _split_flow(inner):
        key, _, value = part.partition(":")
        out[str(_scalar(key))] = _scalar(value)
    return out


def _scalar(text):
    t = text.strip()
    if t in CONSTANTS:
        return CONSTANTS[t]
    if t[0] in "\"'":
        return _quoted(t)
    if re.fullmatch(r"-?\d+", t):
        return int(t)
    if re.fullmatch(r"-?\d+\.\d*([eE][-+]?\d+)?", t):
        return float(t)
    inner = t[1:-1].strip()
    if t.startswith("[") and t.endswith("]"):
        return [_scalar(p) for p in _split_flow(inner)]
    if t.startswith("{") and t.endswith("}"):
        return _flow_mapping(inner)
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


def _is_item(text):
    return text == "-" or text.startswith("- ")


class _BlockReader:
    """Reads (indent, text) lines from `pos` on."""

    def __init__(self, lines):
        self.lines = lines
        self.pos = 0

    def at_end(self):
        return self.pos >= len(self.lines)

    def is_at(self, indent):
        return not self.at_end() and self.lines[self.pos][0] == indent

    def is_deeper(self, indent):
        return not self.at_end() and self.lines[self.pos][0] > indent

    def block(self):
        indent, text = self.lines[self.pos]
        return self.sequence(indent) if _is_item(text) else self.mapping(indent)

    def sequence(self, indent):
        seq = []
        while self.is_at(indent) and _is_item(self.lines[self.pos][1]):
            after_dash = self.lines[self.pos][1][1:]
            rest = after_dash.strip()
            if rest == "":
                self.pos += 1
                seq.append(self.block() if self.is_deeper(indent) else None)
            elif _split_key(rest) and not rest.startswith(("[", "{", "\"", "'")):
                # The mapping that starts on the dash line continues at its first key's column.
                self.lines[self.pos] = (indent + 1 + len(after_dash) - len(after_dash.lstrip(" ")), rest)
                seq.append(self.block())
            else:
                seq.append(_scalar(rest))
                self.pos += 1
        return seq

    def mapping(self, indent):
        mapping = {}
        while self.is_at(indent):
            text = self.lines[self.pos][1]
            entry = _split_key(text)
            if entry is None:
                raise ValueError(f"unsupported YAML line: {text[:60]}")
            self.pos += 1
            key, value = entry
            mapping[key] = self.value(indent, value)
        return mapping

    def value(self, indent, inline):
        if inline in ("|", "|-", ">", ">-", "|+", ">+"):
            return self.literal(indent)
        if inline != "":
            return _scalar(inline)
        # A sequence may stand at its key's own indent.
        nested = self.is_deeper(indent) or (self.is_at(indent) and self.lines[self.pos][1].startswith("- "))
        return self.block() if nested else None

    def literal(self, indent):
        chunk = []
        while self.is_deeper(indent):
            chunk.append(self.lines[self.pos][1])
            self.pos += 1
        return "\n".join(chunk)


def parse_yaml(text):
    lines = []
    for raw in text.splitlines():
        if raw.strip() in ("---", "...") and not raw.startswith(" "):
            continue
        line = _strip_comment(raw.replace("\t", "  "))
        if line.strip():
            lines.append((len(line) - len(line.lstrip(" ")), line.strip()))
    reader = _BlockReader(lines)
    result = reader.block() if lines else None
    if not reader.at_end():
        raise ValueError(f"unsupported YAML near: {lines[reader.pos][1][:60]}")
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
    if depth > 8 or not schema:
        return set()
    nested = [(sub, prefix) for key in ("allOf", "oneOf", "anyOf") for sub in schema.get(key) or []]
    if schema.get("type") == "array" or "items" in schema:
        nested.append((schema.get("items") or {}, prefix + "[]"))
    props = schema.get("properties") or {}
    names = set(schema.get("required") or []) if required_only else set(props)
    paths = {name: f"{prefix}.{name}" if prefix else name for name in names}
    nested += [(props[name], paths[name]) for name in names if name in props]
    out = set(paths.values())
    for sub, path in nested:
        out |= fields(spec, sub, path, depth + 1, required_only)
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


class Operation(NamedTuple):
    """One method of a route, with the document its $refs resolve in."""
    spec: dict
    path_item: dict
    node: dict

    def body(self):
        return self.node.get("requestBody") or {}

    def requires_body(self):
        return bool(resolve(self.spec, self.body()).get("required"))


def leaf(field):
    return field.split(".")[-1]


# Each comparison yields (rule, message, text to find the line by, suggestion).

def response_breaks(where, route, old, new):
    for status, old_response in (old.node.get("responses") or {}).items():
        if not str(status).startswith("2"):
            continue
        new_response = (new.node.get("responses") or {}).get(status)
        if new_response is None:
            yield "response-removed", f"{where} no longer returns {status}.", route, "Keep the status code or add it back."
            continue
        gone = fields(old.spec, json_schema_of(old.spec, old_response)) - fields(new.spec, json_schema_of(new.spec, new_response))
        for field in sorted(gone):
            yield ("response-field-removed", f"{where} {status} response lost field `{field}`.", leaf(field).rstrip("[]") + ":",
                   "Keep the field (deprecated) until every client stopped reading it.")


def body_breaks(where, route, old, new):
    if new.requires_body() and not old.requires_body():
        yield "request-body-required", f"{where} now requires a request body.", route, "Accept a missing body with the old default."
    was_required, is_required = (
        fields(op.spec, json_schema_of(op.spec, op.body()), required_only=True) for op in (old, new))
    for field in sorted(is_required - was_required):
        yield ("request-field-required", f"{where} request body now requires `{field}`.", leaf(field) + ":",
               "Make the field optional with a server-side default.")


def parameter_breaks(where, old, new):
    old_params = params(old.spec, old.path_item, old.node)
    for (place, name), required in sorted(params(new.spec, new.path_item, new.node).items()):
        if required and not old_params.get((place, name), False):
            kind = "is now required" if (place, name) in old_params else "is new and required"
            yield ("parameter-required", f"{where} {place} parameter `{name}` {kind}.", name,
                   "Make the parameter optional with a default.")


def operation_breaks(where, route, old, new):
    yield from response_breaks(where, route, old, new)
    yield from body_breaks(where, route, old, new)
    yield from parameter_breaks(where, old, new)


def compare(base, head, head_text, spec_path):
    breaks, checked = [], 0
    head_paths = head.get("paths") or {}
    for route, base_item in (base.get("paths") or {}).items():
        base_item = resolve(base, base_item)
        if route not in head_paths:
            breaks.append(("path-removed", f"Path {route} was removed.", None,
                           "Keep the route, return 410 with a sunset date, or version the API."))
            continue
        head_item = resolve(head, head_paths[route])
        for method in METHODS:
            if method not in base_item:
                continue
            checked += 1
            where = f"{method.upper()} {route}"
            if method not in head_item:
                breaks.append(("method-removed", f"{where} was removed.", route, "Keep the method or ship it under a new API version."))
                continue
            old = Operation(base, base_item, resolve(base, base_item[method]))
            new = Operation(head, head_item, resolve(head, head_item[method]))
            breaks.extend(operation_breaks(where, route, old, new))
    return [finding(number, spec_path, head_text, *found) for number, found in enumerate(breaks, 1)], checked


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
