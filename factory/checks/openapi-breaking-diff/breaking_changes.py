"""The breaking changes between two readings of the same OpenAPI document."""
from check_result import finding
from spec_schema import Operation, fields, json_schema_of, params, resolve

METHODS = ("get", "put", "post", "delete", "options", "head", "patch", "trace")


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
