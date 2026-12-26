"""What moved between the old and the new rows, value by value, and by how much."""
from decimal import Decimal

from outputs import changed_columns, order, shown
from values import amount, arrow, number, text


def within(was, now, tolerance):
    """Whether two numbers of the same type lie this close; a blank, null or missing value never does."""
    a, b = number(was), number(now)
    return tolerance > 0 and type(was) is type(now) and None not in (a, b) and abs(a - b) <= tolerance


def signed(value):
    return f"{value:+f}" if value else "0"


def moves(before, after, case):
    """One entry per moved value; a row that came or went is one entry of its own."""
    out = []
    for key in sorted(set(before) | set(after), key=order):
        was, now = before.get(key), after.get(key)
        if was is None or now is None:
            out.append({"key": key, "rows": "added" if was is None else "missing", "column": None, "before": was, "now": now})
            continue
        out += [{"key": key, "rows": "changed", "column": column, "before": old, "now": new}
                for column, old, new in changed_columns(was, now, case["ignore"]) if not within(old, new, case["tolerance"])]
    return out


def totals(before, after, case):
    """{column: (old sum, new sum)} for every column of numbers."""
    columns = {column for rows in (before, after) for row in rows.values() for column in row}
    out = {}
    for column in sorted(columns - set(case["key"]) - set(case["ignore"])):
        sums = [[amount(row.get(column)) for row in rows.values()] for rows in (before, after)]
        if None not in sums[0] + sums[1]:
            out[column] = (sum(sums[0], Decimal(0)), sum(sums[1], Decimal(0)))
    return out


def change_by_column(group, columns):
    """How much a group of moves adds to each column of numbers."""
    out = {}
    for move in group:
        for column in columns if move["column"] is None else [move["column"]] if move["column"] in columns else []:
            sides = [(side or {}).get(column) if move["column"] is None else side for side in (move["before"], move["now"])]
            out[column] = out.get(column, Decimal(0)) + amount(sides[1]) - amount(sides[0])
    return out


def example(move):
    if move["column"] is None:
        row = move["now"] or move["before"]
        return f"{shown(move['key'])}: row {move['rows']} ({', '.join(f'{name} {text(value)}' for name, value in row.items())})"
    return f"{shown(move['key'])}: {move['column']} {arrow(move['before'], move['now'])}"


def summed(group, columns):
    changes = change_by_column(group, columns)
    return ", ".join(f"{column} {signed(change)}" for column, change in sorted(changes.items()))
