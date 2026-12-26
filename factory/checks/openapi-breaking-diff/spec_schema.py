"""Reads one OpenAPI document: references, schemas, parameters and operations."""
from typing import NamedTuple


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


class Operation(NamedTuple):
    """One method of a route, with the document its $refs resolve in."""
    spec: dict
    path_item: dict
    node: dict

    def body(self):
        return self.node.get("requestBody") or {}

    def requires_body(self):
        return bool(resolve(self.spec, self.body()).get("required"))
