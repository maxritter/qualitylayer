"""How the output of the old and the new code differs: byte for byte, or row by row."""
import csv
import io
import json

from check_result import CannotCompare

SHOWN = 5


def first_difference(old, new):
    old_lines, new_lines = old.decode("utf-8", "replace").splitlines(), new.decode("utf-8", "replace").splitlines()
    for number, (was, now) in enumerate(zip(old_lines, new_lines), 1):
        if was != now:
            return f"line {number} was `{was[:160]}`, now `{now[:160]}`"
    if len(old_lines) != len(new_lines):
        return f"{len(old_lines)} lines before, {len(new_lines)} now"
    return "only line endings or bytes that are no text differ"


def read_rows(raw):
    """A JSON list of objects, one JSON object per line, or CSV with a header."""
    text = raw.decode("utf-8", "replace").strip()
    if not text:
        return []
    try:
        if text.startswith("["):
            rows = json.loads(text)
        elif text.startswith("{"):
            rows = [json.loads(line) for line in text.splitlines() if line.strip()]
        else:
            rows = list(csv.DictReader(io.StringIO(text)))
    except ValueError as err:
        raise CannotCompare(f"the output is neither JSON rows nor CSV: {err}") from err
    if not all(isinstance(row, dict) for row in rows):
        raise CannotCompare("the output is not a list of rows with named columns")
    if any(None in row for row in rows):
        raise CannotCompare("a row has more values than the header has columns")
    return rows


def by_key(rows, key):
    out = {}
    for row in rows:
        missing = [column for column in key if column not in row]
        if missing:
            raise CannotCompare(f"a row has no column `{missing[0]}`")
        name = ", ".join(str(row[column]) for column in key)
        if name in out:
            raise CannotCompare(f"two rows share the key {name}; name more columns in `key`")
        out[name] = row
    return out


def _changed_columns(was, now, ignore):
    return [f"{column} {was.get(column)!r} -> {now.get(column)!r}"
            for column in sorted((set(was) | set(now)) - set(ignore)) if was.get(column) != now.get(column)]


def row_difference(old, new, key, ignore):
    before = by_key(read_rows(old), key)
    try:
        after = by_key(read_rows(new), key)
    except CannotCompare as err:
        # The old rows can be read by this key, so that is the change's doing.
        return f"in the new output {err}"
    missing = [name for name in before if name not in after]
    extra = [name for name in after if name not in before]
    changed = [(name, columns) for name in before if name in after
               for columns in [_changed_columns(before[name], after[name], ignore)] if columns]
    parts = []
    if missing:
        parts.append(f"{len(missing)} of {len(before)} rows missing ({'; '.join(missing[:SHOWN])})")
    if extra:
        parts.append(f"{len(extra)} rows added ({'; '.join(extra[:SHOWN])})")
    if changed:
        shown = "; ".join(f"{name}: {', '.join(columns[:SHOWN])}" for name, columns in changed[:SHOWN])
        parts.append(f"{len(changed)} rows changed ({shown})")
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
