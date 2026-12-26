"""What moved between the old and the new rows, value by value, and by how much."""
from decimal import Decimal, InvalidOperation


def number(value):
    """The number a cell holds, 0 for an empty one, or None for text; `007` is a name, not a number."""
    text = "" if value is None else str(value).strip()
    if text == "":
        return Decimal(0)
    if isinstance(value, bool) or (text.lstrip("-")[:1] == "0" and text.lstrip("-")[1:2].isdigit()):
        return None
    try:
        parsed = Decimal(text)
    except InvalidOperation:
        return None
    return parsed if parsed.is_finite() else None


def same(was, now, tolerance):
    if was == now:
        return True
    a, b = number(was), number(now)
    return bool(tolerance) and None not in (a, b, was, now) and abs(a - b) <= Decimal(str(tolerance))


def signed(value):
    return f"{value:+f}" if value else "0"


def moves(before, after, case):
    """One entry per moved value; a row that came or went is one entry of its own."""
    out = []
    for key in sorted(set(before) | set(after)):
        was, now = before.get(key), after.get(key)
        if was is None or now is None:
            out.append({"key": key, "rows": "added" if was is None else "missing", "column": None, "before": was, "now": now})
            continue
        for column in sorted((set(was) | set(now)) - set(case["ignore"])):
            if not same(was.get(column), now.get(column), case["tolerance"]):
                out.append({"key": key, "rows": "changed", "column": column,
                            "before": was.get(column), "now": now.get(column)})
    return out


def totals(before, after, case):
    """{column: (old sum, new sum)} for every column of numbers."""
    columns = {column for rows in (before, after) for row in rows.values() for column in row}
    out = {}
    for column in sorted(columns - set(case["key"]) - set(case["ignore"])):
        sums = [[number(row.get(column)) for row in rows.values()] for rows in (before, after)]
        if None not in sums[0] + sums[1]:
            out[column] = (sum(sums[0], Decimal(0)), sum(sums[1], Decimal(0)))
    return out


def change_by_column(group, columns):
    """How much a group of moves adds to each column of numbers."""
    out = {}
    for move in group:
        for column in columns if move["column"] is None else [move["column"]] if move["column"] in columns else []:
            sides = [(side or {}).get(column) if move["column"] is None else side for side in (move["before"], move["now"])]
            out[column] = out.get(column, Decimal(0)) + number(sides[1]) - number(sides[0])
    return out


def example(move):
    if move["column"] is None:
        row = move["now"] or move["before"]
        return f"{move['key']}: row {move['rows']} ({', '.join(f'{name} {value}' for name, value in row.items())})"
    return f"{move['key']}: {move['column']} {move['before']} -> {move['now']}"


def summed(group, columns):
    changes = change_by_column(group, columns)
    return ", ".join(f"{column} {signed(change)}" for column, change in sorted(changes.items()))
