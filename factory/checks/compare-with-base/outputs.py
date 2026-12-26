"""How the output of the old and the new code differs: byte for byte, or row by row."""
import csv
import io

from check_result import CannotCompare
from values import MISSING, key_part, read_json, text

SHOWN = 5


def first_difference(old, new):
    old_lines, new_lines = old.decode("utf-8", "replace").splitlines(), new.decode("utf-8", "replace").splitlines()
    for number, (was, now) in enumerate(zip(old_lines, new_lines), 1):
        if was != now:
            return f"line {number} was `{was[:160]}`, now `{now[:160]}`"
    if len(old_lines) != len(new_lines):
        return f"{len(old_lines)} lines before, {len(new_lines)} now"
    return "only line endings or bytes that are no text differ"


def _csv_rows(written):
    lines = [line for line in csv.reader(io.StringIO(written, newline="")) if line]
    header = lines[0] if lines else []
    twice = [column for column in header if header.count(column) > 1]
    if twice:
        raise CannotCompare(f"the column `{twice[0]}` stands twice in the header; give each column a name of its own")
    if any(len(line) > len(header) for line in lines):
        raise CannotCompare("a row has more values than the header has columns")
    return [dict(zip(header, line)) for line in lines[1:]]


def _json_rows(written):
    if written.lstrip().startswith("["):
        return read_json(written)
    return [read_json(line) for line in written.split("\n") if line.strip()]


def is_json(raw):
    """Whether an output is JSON rows; anything else is read as CSV, where every value is text."""
    return raw.lstrip().startswith((b"[", b"{"))


def read_rows(raw):
    """A JSON list of objects, one JSON object per line, or CSV with a header."""
    # Bytes that are no text stay the bytes they are, so two different ones never read the same.
    written = raw.decode("utf-8", "surrogateescape")
    try:
        rows = (_json_rows if is_json(raw) else _csv_rows)(written)
    except (ValueError, csv.Error) as err:
        raise CannotCompare(f"the output is neither JSON rows nor CSV: {err}") from err
    if not all(isinstance(row, dict) for row in rows):
        raise CannotCompare("the output is not a list of rows with named columns")
    return rows


def shown(key):
    """A row's key as people read it; rows are matched by the tuple, which `X, Y` and `Z` cannot blur."""
    return ", ".join(map(text, key))


def order(key):
    """Sorts keys by how they read; their values may be of different types."""
    return [(text(part), repr(part)) for part in key]


def by_key(rows, key):
    out = {}
    for row in rows:
        missing = [column for column in key if column not in row]
        if missing:
            raise CannotCompare(f"a row has no column `{missing[0]}`")
        name = tuple(key_part(row[column]) for column in key)
        if name in out:
            raise CannotCompare(f"two rows share the key {shown(name)}; name more columns in `key`")
        out[name] = row
    return out


def changed_columns(was, now, ignore):
    """(column, old value, new value) for each value that is not the same to the digit."""
    pairs = [(column, was.get(column, MISSING), now.get(column, MISSING)) for column in sorted((set(was) | set(now)) - set(ignore))]
    return [(column, old, new) for column, old, new in pairs if old != new]


def row_difference(old, new, key, ignore):
    before = by_key(read_rows(old), key)
    try:
        after = by_key(read_rows(new), key)
    except CannotCompare as err:
        # The old rows can be read by this key, so that is the change's doing.
        return f"in the new output {err}"
    missing = [shown(name) for name in before if name not in after]
    extra = [shown(name) for name in after if name not in before]
    changed = [(shown(name), columns) for name in before if name in after
               for columns in [changed_columns(before[name], after[name], ignore)] if columns]
    parts = []
    if missing:
        parts.append(f"{len(missing)} of {len(before)} rows missing ({'; '.join(missing[:SHOWN])})")
    if extra:
        parts.append(f"{len(extra)} rows added ({'; '.join(extra[:SHOWN])})")
    retyped = set(missing) & set(extra)
    if retyped:
        parts.append(f"{len(retyped)} of them only by the type of their key")
    if changed:
        told = "; ".join(f"{name}: {', '.join(f'{column} {was!r} -> {now!r}' for column, was, now in columns[:SHOWN])}"
                         for name, columns in changed[:SHOWN])
        parts.append(f"{len(changed)} rows changed ({told})")
    return ". ".join(parts) or None


def says_nothing(case, raw):
    """Whether an output that is compared holds no line or no row, so that it proves nothing."""
    if case["output"] == "ignore":
        return False
    return not (read_rows(raw) if case["output"] == "rows" else raw.strip())


def difference(case, old, new):
    """What differs between two outputs under this case's rule, or None."""
    if case["output"] == "ignore":
        return None
    if case["output"] == "rows":
        return row_difference(old, new, case["key"], case["ignore"])
    return None if old == new else first_difference(old, new)
