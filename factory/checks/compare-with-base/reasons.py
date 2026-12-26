"""Rows that are meant to move: every difference between old and new needs a reason given beforehand."""
from decimal import Decimal, Inexact

from check_result import CannotCompare, finding
from moves import change_by_column, example, moves, signed, summed, totals
from outputs import SHOWN, by_key, is_json, order, read_rows, shown
from values import DIGITS, amount, text


def covers(reason, move):
    named = move["key"] not in reason["except"] if reason["keys"] is None else move["key"] in reason["keys"]
    return reason["rows"] == move["rows"] and named and (move["column"] is None or move["column"] in reason["columns"])


def spoken_for(reason, before, after):
    """The rows a reason names; `all` are those in both outputs, or every old or new one where rows go or come."""
    if reason["keys"] is not None:
        return list(reason["keys"])
    rows = {"changed": set(before) & set(after), "missing": set(before), "added": set(after)}[reason["rows"]]
    return sorted(rows - set(reason["except"]), key=order)


def without_reason(case, open_moves, columns):
    """One finding per column, and one for the rows that came and the rows that went."""
    groups = {}
    for move in open_moves:
        groups.setdefault(move["column"] or f"rows {move['rows']}", []).append(move)
    found = []
    for what, group in sorted(groups.items()):
        said = f"{what} moved in {len(group)} rows" if group[0]["column"] else f"{len(group)} {what}"
        examples = "; ".join(example(move) for move in group[:SHOWN])
        found.append(finding(
            "no-reason", f"{case['name']}/{what}",
            f"{case['name']}: {said} without an agreed reason ({summed(group, columns) or 'no numbers'}). {examples}",
            "Trace one of these rows back to the input. Either the code is wrong, or the rule reaches rows nobody has agreed on yet."))
    return found


def did_not_move(case, reason, rows, all_moves):
    """A reason holds only when each row it names moved in each column it names."""
    moved = {(move["key"], move["column"]) for move in all_moves if covers(reason, move)}
    columns = reason["columns"] or [None]
    still = [(key, open_ones) for key in rows for open_ones in [[column for column in columns if (key, column) not in moved]] if open_ones]
    if rows and not still:
        return []
    names = [shown(key) if reason["rows"] != "changed" else f"{shown(key)}: {', '.join(open_ones)}" for key, open_ones in still]
    if not rows:
        what = "there is no row it could stand for"
    elif reason["rows"] == "changed":
        what = f"{sum(len(open_ones) for _, open_ones in still)} values should have changed and did not"
    else:
        what = f"{len(still)} rows should be {reason['rows']} and are not"
    where = f" ({'; '.join(names[:SHOWN])}{'; …' if len(names) > SHOWN else ''})" if names else ""
    return [finding(
        "did-not-move", f"{case['name']}/{reason['why']}", f"{case['name']}: {what}{where}. Reason given: {reason['why']}",
        "Work one of them out from the input. Either the code is wrong, or the rule leaves it as it was: then name only the rows and "
        "columns that move, or list the rows that stay under `except` beside `\"keys\": \"all\"`.")]


def wrong_totals(case, sums):
    found = []
    for column, agreed in sorted(case["totals"].items()):
        if column not in sums:
            found.append(finding("total", f"{case['name']}/{column}", f"{case['name']}: `{column}` is no column of numbers."))
            continue
        change = sums[column][1] - sums[column][0]
        if abs(change - Decimal(str(agreed))) > Decimal(str(case["tolerance"])):
            found.append(finding("total", f"{case['name']}/{column}",
                                 f"{case['name']}: the total of {column} changes by {signed(change)}, agreed was {signed(Decimal(str(agreed)))}."))
    return found


def as_text(reason):
    """The reason for CSV rows, whose keys are text however the comparison file writes them."""
    return {**reason, **{named: reason[named] and dict.fromkeys(tuple(map(text, key)) for key in reason[named])
                         for named in ("keys", "except")}}


def refuse_other_types(reasons, rows):
    """A key written as text where the output has a number, or the other way round, names no row: say so."""
    read = {tuple(map(text, key)) for key in rows}
    for reason in reasons:
        for key in [*(reason["keys"] or []), *reason["except"]]:
            if key not in rows and tuple(map(text, key)) in read:
                raise CannotCompare(f"a reason names the row {shown(key)} by a value of another type; write it as the output does, with or without quotes")


def explain(case, old, new):
    """(one line, findings, what the page and the reviewer need) for two outputs whose rows may move."""
    if not (is_json(old) or is_json(new)):
        case = {**case, "reasons": [as_text(reason) for reason in case["reasons"]]}
    try:
        return _explained(case, old, new)
    except Inexact as err:
        raise CannotCompare(f"a sum or a difference needs more than {DIGITS} digits, so it would be rounded") from err


def _explained(case, old, new):
    before = by_key(read_rows(old), case["key"])
    try:
        after = by_key(read_rows(new), case["key"])
    except CannotCompare as err:
        # The old rows have this key and the new ones do not: that is the change's doing.
        found = finding("rows-broken", case["name"], f"{case['name']}: in the new output {err}.")
        return found["message"], [found], {"name": case["name"], "withoutReason": [str(err)]}
    refuse_other_types(case["reasons"], {**before, **after})
    all_moves, sums = moves(before, after, case), totals(before, after, case)
    # A value that moved for several reasons counts under all of them together, so no reason gets the
    # amount of another and the groups still add up to the whole difference.
    groups, open_moves = {}, []
    for move in all_moves:
        why = " + ".join(reason["why"] for reason in case["reasons"] if covers(reason, move))
        (groups.setdefault(why, []) if why else open_moves).append(move)
    findings = without_reason(case, open_moves, sums) + wrong_totals(case, sums)
    for reason in case["reasons"]:
        findings += did_not_move(case, reason, spoken_for(reason, before, after), all_moves)
    changed = {column: now - was for column, (was, now) in sums.items() if now != was}
    line = (f"{case['name']}: {len({move['key'] for move in all_moves})} of {len(set(before) | set(after))} rows moved, "
            f"{len({move['key'] for move in open_moves})} without a reason; totals: "
            f"{', '.join(f'{column} {signed(change)}' for column, change in changed.items()) or 'unchanged'}")
    by_size = sorted((move for move in all_moves if move["column"] in sums),
                     key=lambda move: abs(amount(move["now"]) - amount(move["before"])), reverse=True)
    return line, findings, {
        "name": case["name"], "rows": {"before": len(before), "now": len(after)},
        "totals": {column: {"before": str(was), "now": str(now), "change": signed(now - was)} for column, (was, now) in sums.items()},
        "reasons": [{"why": why, "rows": len({move["key"] for move in group}),
                     "change": {column: signed(change) for column, change in change_by_column(group, sums).items()},
                     "example": example(group[0])} for why, group in groups.items()],
        "withoutReason": [example(move) for move in open_moves[:50]],
        "largest": [example(move) for move in by_size[:10]],
        "notCompared": case["ignore"],
    }
