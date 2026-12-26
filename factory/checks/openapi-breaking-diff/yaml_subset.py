"""YAML subset reader: block mappings and block sequences; yaml_scalars.py reads their values."""
import re

from yaml_scalars import scalar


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
    return str(scalar(m.group(1))), m.group(2)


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
                seq.append(scalar(rest))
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
            return scalar(inline)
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
