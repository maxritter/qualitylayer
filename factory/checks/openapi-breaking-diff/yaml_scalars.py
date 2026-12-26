"""Reads one YAML value: constants, numbers, quoted text and flow [] / {}."""
import json
import re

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
        out[str(scalar(key))] = scalar(value)
    return out


def _number(text):
    """The int or float written here, or None."""
    if re.fullmatch(r"-?\d+", text):
        return int(text)
    if re.fullmatch(r"-?\d+\.\d*([eE][-+]?\d+)?", text):
        return float(text)
    return None


def _flow(text):
    """The [] list or {} mapping written here, or None."""
    inner = text[1:-1].strip()
    if text.startswith("[") and text.endswith("]"):
        return [scalar(p) for p in _split_flow(inner)]
    if text.startswith("{") and text.endswith("}"):
        return _flow_mapping(inner)
    return None


def scalar(text):
    t = text.strip()
    if t in CONSTANTS:
        return CONSTANTS[t]
    if t[0] in "\"'":
        return _quoted(t)
    for read in (_number, _flow):
        value = read(t)
        if value is not None:
            return value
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
